import { ADULT_JERSEY_CHART, DEFAULT_PAYMENT_INFO, KIDS_JERSEY_CHART } from '@/data/defaultConfig'
import type { JerseySize, PricingTier, RaceCategory, RegistrationOrder } from '@/types/funrun'
import {
  formatDateTimeID,
  getWibDateKey,
  splitOrderCategoryStats,
  summarizeDailyPurchaseStats,
  summarizeWaveAndCategorySales,
} from '@/utils/pricing'

export interface ExcelCell {
  value: string | number
  type?: 'string' | 'number'
  style?: number
}

export interface NormalizedExcelImage {
  data: Uint8Array
  extension: 'jpg' | 'png'
  widthPx: number
  heightPx: number
}

export interface ExcelEmbeddedImage extends NormalizedExcelImage {
  /** 0-based row index inside sheet.rows */
  rowIndex: number
  /** 0-based column index inside sheet.rows */
  colIndex: number
  name?: string
  description?: string
}

export interface ExcelSheetInput {
  name: string
  columns?: number[]
  freezeTopRow?: boolean
  autoFilterLastCol?: number
  rowHeights?: Record<number, number>
  images?: ExcelEmbeddedImage[]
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

const EMU_PER_PX = 9525
const PROOF_IMAGE_COL_WIDTH_CHARS = 36
const PROOF_IMAGE_ROW_HEIGHT_PT = 124

/** Reads pixel dimensions directly from raw PNG/JPEG headers without external libraries. */
export function detectImageDimensions(
  bytes: Uint8Array,
): { extension: 'jpg' | 'png'; widthPx: number; heightPx: number } | null {
  if (bytes.length < 24) return null

  // PNG: 89 50 4E 47 0D 0A 1A 0A -> IHDR width (16..19), height (20..23)
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const widthPx = view.getUint32(16, false)
    const heightPx = view.getUint32(20, false)
    if (widthPx > 0 && heightPx > 0) {
      return { extension: 'png', widthPx, heightPx }
    }
    return null
  }

  // JPEG: FF D8 -> scan markers for SOF0..SOF15 (except DHT 0xC4, JPG 0xC8, DAC 0xCC)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2
    while (pos + 4 < bytes.length) {
      if (bytes[pos] !== 0xff) {
        pos += 1
        continue
      }
      while (pos < bytes.length && bytes[pos] === 0xff) pos += 1
      if (pos >= bytes.length) break
      const marker = bytes[pos]!
      pos += 1
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        continue
      }
      if (pos + 2 > bytes.length) break
      const segLen = (bytes[pos]! << 8) | bytes[pos + 1]!
      if (segLen < 2 || pos + segLen > bytes.length) break
      const isSof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      if (isSof && pos + 7 < bytes.length) {
        const heightPx = (bytes[pos + 3]! << 8) | bytes[pos + 4]!
        const widthPx = (bytes[pos + 5]! << 8) | bytes[pos + 6]!
        if (widthPx > 0 && heightPx > 0) {
          return { extension: 'jpg', widthPx, heightPx }
        }
      }
      pos += segLen
    }
    return { extension: 'jpg', widthPx: 320, heightPx: 220 }
  }

  return null
}

/**
 * Normalizes uploaded payment proof bytes into Excel-compatible JPEG thumbnails (max 360x240 px)
 * in browser environments so even large smartphone photos or WebP screenshots render cleanly
 * inside .xlsx rows without bloating workbook file size.
 */
export async function normalizeProofImageForExcel(
  rawBytes: Uint8Array,
  mimeType = 'image/jpeg',
  maxWidth = 360,
  maxHeight = 240,
): Promise<NormalizedExcelImage | null> {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.length < 16) return null

  if (
    typeof document !== 'undefined' &&
    typeof Image !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    try {
      const safeBuf = rawBytes.buffer.slice(
        rawBytes.byteOffset,
        rawBytes.byteOffset + rawBytes.byteLength,
      ) as ArrayBuffer
      const blob = new Blob([safeBuf], { type: mimeType || 'image/jpeg' })
      const objUrl = URL.createObjectURL(blob)
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image()
          el.onload = () => resolve(el)
          el.onerror = () => reject(new Error('Image decode failed'))
          el.src = objUrl
        })
        const srcW = Math.max(1, img.naturalWidth || img.width || 320)
        const srcH = Math.max(1, img.naturalHeight || img.height || 220)
        const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH)
        const dstW = Math.max(1, Math.round(srcW * scale))
        const dstH = Math.max(1, Math.round(srcH * scale))

        const canvas = document.createElement('canvas')
        canvas.width = dstW
        canvas.height = dstH
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, dstW, dstH)
          ctx.drawImage(img, 0, 0, dstW, dstH)
          const jpegBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.84),
          )
          if (jpegBlob && jpegBlob.size > 0) {
            const outBytes = new Uint8Array(await jpegBlob.arrayBuffer())
            return {
              data: outBytes,
              extension: 'jpg',
              widthPx: dstW,
              heightPx: dstH,
            }
          }
        }
      } finally {
        URL.revokeObjectURL(objUrl)
      }
    } catch {
      // Fall back to direct JPEG/PNG inspection below
    }
  }

  const parsed = detectImageDimensions(rawBytes)
  if (!parsed) return null
  return {
    data: rawBytes,
    extension: parsed.extension,
    widthPx: parsed.widthPx,
    heightPx: parsed.heightPx,
  }
}

function excelColCharsToPx(widthChars: number): number {
  return Math.max(48, Math.floor(widthChars * 7 + 5))
}

function excelRowPtToPx(heightPt: number): number {
  return Math.max(20, Math.round((heightPt * 96) / 72))
}

function buildWorksheetXml(
  sheet: ExcelSheetInput,
  resolvedWidths: number[],
  drawingRelId?: string,
): string {
  const colsXml =
    resolvedWidths.length > 0
      ? `<cols>${resolvedWidths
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
    const explicitHeight = sheet.rowHeights?.[rIdx]
    const htAttr =
      typeof explicitHeight === 'number' && explicitHeight > 0
        ? ` ht="${explicitHeight}" customHeight="1"`
        : rIdx === 0 && sheet.freezeTopRow !== false
          ? ' ht="24" customHeight="1"'
          : ''
    rowXmlParts.push(`<row r="${excelRow}"${htAttr}>${cellXmlParts.join('')}</row>`)
  }

  const filterColCount =
    sheet.autoFilterLastCol ??
    (sheet.freezeTopRow !== false && sheet.rows[0]?.length ? sheet.rows[0].length : 0)
  const autoFilterXml =
    filterColCount > 0 && sheet.rows.length > 1
      ? `<autoFilter ref="A1:${colIndexToLetter(filterColCount - 1)}${sheet.rows.length}"/>`
      : ''

  const drawingXml = drawingRelId ? `<drawing r:id="${drawingRelId}"/>` : ''

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    freezeXml,
    '<sheetFormatPr defaultRowHeight="20"/>',
    colsXml,
    `<sheetData>${rowXmlParts.join('')}</sheetData>`,
    autoFilterXml,
    drawingXml,
    '</worksheet>',
  ].join('')
}

function buildWorksheetRelsXml(drawingTargetRelPath: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="${escapeXml(drawingTargetRelPath)}"/>
</Relationships>`
}

function buildDrawingRelsXml(mediaTargets: Array<{ relId: string; target: string }>): string {
  const rels = mediaTargets
    .map(
      (m) =>
        `<Relationship Id="${m.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${escapeXml(m.target)}"/>`,
    )
    .join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`
}

function buildDrawingXml(
  sheet: ExcelSheetInput,
  resolvedWidths: number[],
  images: Array<{ img: ExcelEmbeddedImage; relId: string; picId: number }>,
): string {
  const anchors = images
    .map(({ img, relId, picId }) => {
      const colChars = resolvedWidths[img.colIndex] ?? PROOF_IMAGE_COL_WIDTH_CHARS
      const colPx = excelColCharsToPx(colChars)
      const rowPt = sheet.rowHeights?.[img.rowIndex] ?? PROOF_IMAGE_ROW_HEIGHT_PT
      const rowPx = excelRowPtToPx(rowPt)

      const maxBoxW = Math.max(24, colPx - 16)
      const maxBoxH = Math.max(24, rowPx - 16)
      const scale = Math.min(maxBoxW / Math.max(1, img.widthPx), maxBoxH / Math.max(1, img.heightPx))
      const drawW = Math.max(16, Math.round(img.widthPx * scale))
      const drawH = Math.max(16, Math.round(img.heightPx * scale))

      const leftPx = Math.max(4, Math.round((colPx - drawW) / 2))
      const topPx = Math.max(4, Math.round((rowPx - drawH) / 2))

      const fromColOff = leftPx * EMU_PER_PX
      const fromRowOff = topPx * EMU_PER_PX
      const widthEmu = drawW * EMU_PER_PX
      const heightEmu = drawH * EMU_PER_PX
      const toColOff = fromColOff + widthEmu
      const toRowOff = fromRowOff + heightEmu

      const picName = escapeXml(img.name || `Bukti_${picId}`)
      const picDesc = escapeXml(img.description || `Bukti Pembayaran ${picId}`)

      return `<xdr:twoCellAnchor editAs="oneCell">
  <xdr:from><xdr:col>${img.colIndex}</xdr:col><xdr:colOff>${fromColOff}</xdr:colOff><xdr:row>${img.rowIndex}</xdr:row><xdr:rowOff>${fromRowOff}</xdr:rowOff></xdr:from>
  <xdr:to><xdr:col>${img.colIndex}</xdr:col><xdr:colOff>${toColOff}</xdr:colOff><xdr:row>${img.rowIndex}</xdr:row><xdr:rowOff>${toRowOff}</xdr:rowOff></xdr:to>
  <xdr:pic>
    <xdr:nvPicPr>
      <xdr:cNvPr id="${picId}" name="${picName}" descr="${picDesc}"/>
      <xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>
    </xdr:nvPicPr>
    <xdr:blipFill>
      <a:blip r:embed="${relId}"/>
      <a:stretch><a:fillRect/></a:stretch>
    </xdr:blipFill>
    <xdr:spPr>
      <a:xfrm><a:off x="${fromColOff}" y="${fromRowOff}"/><a:ext cx="${widthEmu}" cy="${heightEmu}"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    </xdr:spPr>
  </xdr:pic>
  <xdr:clientData/>
</xdr:twoCellAnchor>`
    })
    .join('')

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}</xdr:wsDr>`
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

  const usedImageExts = new Set<'jpg' | 'png'>()
  const drawingOverrides: string[] = []
  const extraFiles: Array<{ path: string; data: Uint8Array }> = []
  const sheetXmlFiles: Array<{ path: string; data: Uint8Array }> = []

  let drawingCounter = 0
  let mediaCounter = 0

  safeSheets.forEach((s, idx) => {
    const sheetNum = idx + 1
    const resolvedWidths = s.columns ?? computeColWidths(s.rows)
    const sheetImages = (s.images ?? []).filter((img) => img.data.length > 0)

    if (sheetImages.length > 0) {
      drawingCounter += 1
      const drawingNum = drawingCounter
      drawingOverrides.push(
        `<Override PartName="/xl/drawings/drawing${drawingNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`,
      )

      const mappedImgs: Array<{ img: ExcelEmbeddedImage; relId: string; picId: number }> = []
      const drawingRels: Array<{ relId: string; target: string }> = []

      sheetImages.forEach((img, localIdx) => {
        mediaCounter += 1
        const ext = img.extension === 'png' ? 'png' : 'jpg'
        usedImageExts.add(ext)
        const mediaFilename = `image${mediaCounter}.${ext}`
        const relId = `rId${localIdx + 1}`

        extraFiles.push({
          path: `xl/media/${mediaFilename}`,
          data: img.data,
        })
        drawingRels.push({
          relId,
          target: `../media/${mediaFilename}`,
        })
        mappedImgs.push({
          img,
          relId,
          picId: mediaCounter + 1,
        })
      })

      extraFiles.push({
        path: `xl/drawings/drawing${drawingNum}.xml`,
        data: textEncoder.encode(buildDrawingXml(s, resolvedWidths, mappedImgs)),
      })
      extraFiles.push({
        path: `xl/drawings/_rels/drawing${drawingNum}.xml.rels`,
        data: textEncoder.encode(buildDrawingRelsXml(drawingRels)),
      })
      extraFiles.push({
        path: `xl/worksheets/_rels/sheet${sheetNum}.xml.rels`,
        data: textEncoder.encode(buildWorksheetRelsXml(`../drawings/drawing${drawingNum}.xml`)),
      })

      sheetXmlFiles.push({
        path: `xl/worksheets/sheet${sheetNum}.xml`,
        data: textEncoder.encode(buildWorksheetXml(s, resolvedWidths, 'rId1')),
      })
    } else {
      sheetXmlFiles.push({
        path: `xl/worksheets/sheet${sheetNum}.xml`,
        data: textEncoder.encode(buildWorksheetXml(s, resolvedWidths)),
      })
    }
  })

  const imageDefaultTypes = Array.from(usedImageExts)
    .map(
      (ext) =>
        `<Default Extension="${ext}" ContentType="${ext === 'png' ? 'image/png' : 'image/jpeg'}"/>`,
    )
    .join('')

  const contentTypeOverrides = [
    ...safeSheets.map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ),
    ...drawingOverrides,
  ].join('')

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${imageDefaultTypes}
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
    ...sheetXmlFiles,
    ...extraFiles,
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

export function buildPaymentsRecapSheet(
  orders: RegistrationOrder[],
  proofImagesByOrderId?: ReadonlyMap<string, NormalizedExcelImage>,
): ExcelSheetInput {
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
    'Foto Bukti Bayar',
    'Nama Pengirim QRIS',
    'Catatan Pengirim',
    'Waktu Upload Bukti',
    'File Bukti (Database)',
    'Hash SHA-256 Bukti',
    'Waktu Verifikasi',
    'Alasan Penolakan',
  ]

  const PROOF_IMAGE_COL_INDEX = 17
  const rows: ExcelCell[][] = [headers.map((h) => ({ value: h, style: EXCEL_STYLE.HEADER }))]
  const rowHeights: Record<number, number> = {}
  const images: ExcelEmbeddedImage[] = []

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

    const hasProof = Boolean(ord.payment.hasProofImage || ord.payment.proofUploadedAt || ord.payment.proofStoragePath)
    const embeddedImage = proofImagesByOrderId?.get(ord.orderId)
    const rowIdx = rows.length

    if (embeddedImage) {
      rowHeights[rowIdx] = PROOF_IMAGE_ROW_HEIGHT_PT
      images.push({
        ...embeddedImage,
        rowIndex: rowIdx,
        colIndex: PROOF_IMAGE_COL_INDEX,
        name: `Bukti_${ord.bookingCode}`,
        description: `Bukti bayar ${ord.bookingCode} (${ord.buyer.fullName})`,
      })
    }

    const proofStatus = ord.isGiveaway
      ? 'Klaim Referal Rp 0'
      : hasProof
        ? sameHashPeers.length > 0
          ? `Sudah Unggah (1x) [Cek Mutasi: Hash Sama dg ${sameHashPeers.join(', ')}]`
          : 'Sudah Unggah (1x)'
        : 'Belum Unggah'

    const proofImageCellText = embeddedImage
      ? ''
      : ord.isGiveaway
        ? 'Klaim Referal Rp 0'
        : hasProof
          ? proofImagesByOrderId
            ? 'Gagal Memuat Gambar'
            : 'Tersimpan di Server'
          : '-'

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
      { value: proofImageCellText },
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
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
  ])

  const autoWidths = computeColWidths(rows)
  autoWidths[PROOF_IMAGE_COL_INDEX] = PROOF_IMAGE_COL_WIDTH_CHARS

  return {
    name: 'Rekap Bukti & Nominal',
    columns: autoWidths,
    freezeTopRow: true,
    rowHeights,
    images,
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

  const tierMap = new Map(tiers.map((t) => [t.id, t]))
  for (const cat of categories) {
    let paidQty = 0
    let heldQty = 0
    let revPaid = 0
    for (const o of orders) {
      const split = splitOrderCategoryStats(o, tierMap.get(o.tierId))
      const qty = cat.id === 'kiddash' ? split.kidDashTickets : split.funrunTickets
      if (qty <= 0) continue
      if (o.payment.status === 'PAID') {
        paidQty += qty
        revPaid += cat.id === 'kiddash' ? split.kidDashPaidAmount : split.funrunPaidAmount
      } else if (o.payment.status === 'WAITING_VERIFICATION' || o.payment.status === 'PENDING_PROOF') {
        heldQty += qty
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

  const kdCat = categories.find((c) => c.id === 'kiddash')
  const waveSummaryRows = summarizeWaveAndCategorySales(orders, tiers, kdCat?.quota ?? 150)
  for (const row of waveSummaryRows.filter((r) => r.id !== 'kiddash')) {
    rows.push([
      { value: row.name },
      { value: row.cap, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: row.paidTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: row.pendingTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: row.paidAmount, type: 'number', style: EXCEL_STYLE.CURRENCY },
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
  proofImagesByOrderId?: ReadonlyMap<string, NormalizedExcelImage>,
): Uint8Array {
  return buildWorkbookXlsx([
    buildExecutiveSummarySheet(orders, categories, tiers),
    buildPaymentsRecapSheet(orders, proofImagesByOrderId),
    buildParticipantsBiodataSheet(orders),
  ])
}

export function exportParticipantsBiodataXlsx(orders: RegistrationOrder[]): Uint8Array {
  return buildWorkbookXlsx([buildParticipantsBiodataSheet(orders)])
}

export function exportPaymentsRecapXlsx(
  orders: RegistrationOrder[],
  proofImagesByOrderId?: ReadonlyMap<string, NormalizedExcelImage>,
): Uint8Array {
  return buildWorkbookXlsx([buildPaymentsRecapSheet(orders, proofImagesByOrderId)])
}

/**
 * Generates a 2-sheet Excel workbook grouping incoming money and ticket counts by buyer purchase input date (WIB).
 */
export function exportDailyPurchaseRecapXlsx(
  orders: RegistrationOrder[],
  tiers: PricingTier[],
  filterDateKey?: string,
): Uint8Array {
  const cleanFilter = String(filterDateKey ?? '').trim()
  const allDays = summarizeDailyPurchaseStats(orders, tiers)
  const dailyRows = cleanFilter ? allDays.filter((r) => r.dateKey === cleanFilter) : allDays

  const summaryRows: ExcelCell[][] = [
    [
      {
        value: 'REKAP UANG & TIKET MASUK PER TANGGAL INPUT PEMBELIAN USER (WIB)',
        style: EXCEL_STYLE.SECTION_TITLE,
      },
      ...Array.from({ length: 14 }, () => ({ value: '', style: EXCEL_STYLE.SECTION_TITLE })),
    ],
    [
      {
        value: `Periode: ${cleanFilter ? `Khusus Tanggal ${cleanFilter}` : 'Semua Tanggal'} · Waktu Tarik: ${formatDateTimeID(new Date().toISOString())} WIB`,
      },
    ],
    [],
    [
      { value: 'No', style: EXCEL_STYLE.HEADER },
      { value: 'Tanggal Beli (WIB)', style: EXCEL_STYLE.HEADER },
      { value: 'Kode Tanggal', style: EXCEL_STYLE.HEADER },
      { value: 'Total Input Order', style: EXCEL_STYLE.HEADER },
      { value: 'Total Input Tiket', style: EXCEL_STYLE.HEADER },
      { value: 'Order Lunas (PAID)', style: EXCEL_STYLE.HEADER },
      { value: 'Tiket Lunas Total', style: EXCEL_STYLE.HEADER },
      { value: 'Umum 5K Lunas', style: EXCEL_STYLE.HEADER },
      { value: 'Kids Dash 1K Lunas', style: EXCEL_STYLE.HEADER },
      { value: 'Uang Lunas (Rp)', style: EXCEL_STYLE.HEADER },
      { value: 'Tiket Antre Verifikasi', style: EXCEL_STYLE.HEADER },
      { value: 'Uang Antre Verifikasi (Rp)', style: EXCEL_STYLE.HEADER },
      { value: 'Total Potensi Masuk (Rp)', style: EXCEL_STYLE.HEADER },
      { value: 'Hold 10 Menit (Tiket)', style: EXCEL_STYLE.HEADER },
      { value: 'Ditolak / Expired / Batal (Tiket)', style: EXCEL_STYLE.HEADER },
    ],
  ]

  const tot = {
    totalOrders: 0,
    totalTickets: 0,
    paidOrders: 0,
    paidTickets: 0,
    paidFr: 0,
    paidKd: 0,
    paidAmt: 0,
    waitTix: 0,
    waitAmt: 0,
    incAmt: 0,
    holdTix: 0,
    closedTix: 0,
  }

  dailyRows.forEach((r, idx) => {
    tot.totalOrders += r.totalOrders
    tot.totalTickets += r.totalTickets
    tot.paidOrders += r.paidOrders
    tot.paidTickets += r.paidTickets
    tot.paidFr += r.paidFunrunTickets
    tot.paidKd += r.paidKidDashTickets
    tot.paidAmt += r.paidAmount
    tot.waitTix += r.waitingTickets
    tot.waitAmt += r.waitingAmount
    tot.incAmt += r.incomingAmount
    tot.holdTix += r.pendingHoldTickets
    tot.closedTix += r.closedTickets

    summaryRows.push([
      { value: idx + 1, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.dateLabel },
      { value: r.dateKey },
      { value: r.totalOrders, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.totalTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.paidOrders, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.paidTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.paidFunrunTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.paidKidDashTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.paidAmount, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: r.waitingTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.waitingAmount, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: r.incomingAmount, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: r.pendingHoldTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: r.closedTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
    ])
  })

  summaryRows.push([
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: `TOTAL (${dailyRows.length} HARI)`, style: EXCEL_STYLE.TOTAL_LABEL },
    { value: cleanFilter || 'SEMUA', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.totalOrders, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.totalTickets, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.paidOrders, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.paidTickets, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.paidFr, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.paidKd, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.paidAmt, type: 'number', style: EXCEL_STYLE.TOTAL_CURRENCY },
    { value: tot.waitTix, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.waitAmt, type: 'number', style: EXCEL_STYLE.TOTAL_CURRENCY },
    { value: tot.incAmt, type: 'number', style: EXCEL_STYLE.TOTAL_CURRENCY },
    { value: tot.holdTix, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: tot.closedTix, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
  ])

  const dailySummarySheet: ExcelSheetInput = {
    name: 'Rekap Per Tanggal',
    columns: [6, 18, 14, 16, 16, 16, 16, 16, 18, 22, 20, 24, 24, 16, 26],
    freezeTopRow: false,
    autoFilterLastCol: 0,
    rows: summaryRows,
  }

  const tierMap = new Map(tiers.map((t) => [t.id, t]))
  const matchedOrders = (cleanFilter
    ? orders.filter((o) => getWibDateKey(o.createdAt) === cleanFilter)
    : [...orders]
  ).sort((a, b) => {
    const dkA = getWibDateKey(a.createdAt)
    const dkB = getWibDateKey(b.createdAt)
    if (dkA !== dkB) return dkB.localeCompare(dkA)
    return Date.parse(a.createdAt) - Date.parse(b.createdAt)
  })

  const detailRows: ExcelCell[][] = [
    [
      'No',
      'Tanggal Beli (WIB)',
      'Waktu Input (WIB)',
      'Kode Booking',
      'Nama Pemesan',
      'No. WA',
      'Gelombang',
      'Tiket Umum 5K',
      'Tiket Kids Dash 1K',
      'Total Tiket',
      'Nominal Tagihan (Rp)',
      'Nominal Lunas (Rp)',
      'Status Pembayaran',
      'Nama Pengirim Bukti',
      'Waktu Upload Bukti',
      'Waktu Disetujui Admin',
      'Kode Voucher / Promo',
    ].map((h) => ({ value: h, style: EXCEL_STYLE.HEADER })),
  ]

  let sumFr = 0
  let sumKd = 0
  let sumQty = 0
  let sumBill = 0
  let sumPaid = 0

  matchedOrders.forEach((ord, idx) => {
    const split = splitOrderCategoryStats(ord, tierMap.get(ord.tierId))
    const totalQty = split.funrunTickets + split.kidDashTickets || ord.participants.length
    const paidVal = ord.payment.status === 'PAID' ? ord.totalAmount : 0
    sumFr += split.funrunTickets
    sumKd += split.kidDashTickets
    sumQty += totalQty
    sumBill += ord.totalAmount
    sumPaid += paidVal

    detailRows.push([
      { value: idx + 1, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: getWibDateKey(ord.createdAt) || '-' },
      { value: formatDateTimeID(ord.createdAt) },
      { value: ord.bookingCode },
      { value: ord.buyer.fullName },
      { value: ord.buyer.phone },
      { value: ord.tierName },
      { value: split.funrunTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: split.kidDashTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: totalQty, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: ord.totalAmount, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: paidVal, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: paymentStatusLabel(ord.payment.status), style: statusStyleFor(ord.payment.status) },
      { value: ord.payment.proofSenderName ?? '-' },
      { value: ord.payment.proofUploadedAt ? formatDateTimeID(ord.payment.proofUploadedAt) : '-' },
      { value: ord.payment.paidAt ? formatDateTimeID(ord.payment.paidAt) : '-' },
      { value: ord.promoCode ?? '-' },
    ])
  })

  detailRows.push([
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: 'TOTAL TRANSAKSI', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: `${matchedOrders.length} pesanan`, style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: sumFr, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: sumKd, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: sumQty, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: sumBill, type: 'number', style: EXCEL_STYLE.TOTAL_CURRENCY },
    { value: sumPaid, type: 'number', style: EXCEL_STYLE.TOTAL_CURRENCY },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
  ])

  const detailSheet: ExcelSheetInput = {
    name: 'Rincian Transaksi',
    columns: [6, 15, 22, 16, 26, 18, 16, 14, 16, 13, 22, 22, 24, 24, 22, 22, 16],
    freezeTopRow: true,
    autoFilterLastCol: 16,
    rows: detailRows,
  }

  return buildWorkbookXlsx([dailySummarySheet, detailSheet])
}
