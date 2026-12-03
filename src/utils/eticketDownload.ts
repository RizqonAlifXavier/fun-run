import { DEFAULT_EVENT_INFO } from '@/data/defaultConfig'
import type { ParticipantBio, RegistrationOrder } from '@/types/funrun'

const QR_GRID_SIZE = 21

/**
 * Generates a deterministic 21x21 QR matrix with finder patterns matching QrisCode.vue.
 */
export function generateQrMatrix(payload: string): boolean[][] {
  const matrix: boolean[][] = Array.from({ length: QR_GRID_SIZE }, () =>
    Array.from({ length: QR_GRID_SIZE }, () => false),
  )

  const drawFinder = (startR: number, startC: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4
        const row = matrix[startR + r]
        if (row) {
          row[startC + c] = isBorder || isCenter
        }
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(0, QR_GRID_SIZE - 7)
  drawFinder(QR_GRID_SIZE - 7, 0)

  let hash = 2166136261
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  for (let r = 0; r < QR_GRID_SIZE; r++) {
    for (let c = 0; c < QR_GRID_SIZE; c++) {
      const inTopLeft = r < 8 && c < 8
      const inTopRight = r < 8 && c >= QR_GRID_SIZE - 8
      const inBottomLeft = r >= QR_GRID_SIZE - 8 && c < 8
      if (inTopLeft || inTopRight || inBottomLeft) continue

      const row = matrix[r]
      if (!row) continue
      const bit = ((hash >>> ((r * 7 + c) % 24)) ^ (r * 3 + c * 5)) & 1
      row[c] = bit === 1
    }
  }

  return matrix
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let out = text
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1)
  }
  return `${out}…`
}

function drawSingleTicketCard(
  ctx: CanvasRenderingContext2D,
  order: RegistrationOrder,
  p: ParticipantBio,
  idx: number,
  totalCount: number,
  offsetX: number,
  offsetY: number,
  cardWidth: number,
  cardHeight: number,
): void {
  const stubX = offsetX + cardWidth - 310
  const mainW = stubX - offsetX
  const fontStack = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif'

  // Outer card background & border
  ctx.save()
  drawRoundedRect(ctx, offsetX, offsetY, cardWidth, cardHeight, 18)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.strokeStyle = '#b3cebf'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.clip()

  // Dark emerald header strip across left main section
  ctx.fillStyle = '#04291d'
  ctx.fillRect(offsetX, offsetY, mainW, 92)

  // Right stub subtle mint surface
  ctx.fillStyle = '#f3f9f5'
  ctx.fillRect(stubX, offsetY, cardWidth - mainW, cardHeight)

  // Header text
  ctx.fillStyle = '#86efac'
  ctx.font = `700 13px ${fontStack}`
  ctx.fillText('E-TICKET RESMI & VOUCHER RACE PACK', offsetX + 32, offsetY + 34)

  ctx.fillStyle = '#ffffff'
  ctx.font = `700 22px ${fontStack}`
  ctx.fillText(DEFAULT_EVENT_INFO.brandName, offsetX + 32, offsetY + 66)

  ctx.fillStyle = '#bbf7d0'
  ctx.font = `600 13px ${fontStack}`
  ctx.textAlign = 'right'
  ctx.fillText(`TIKET ${idx + 1} DARI ${totalCount}`, stubX - 28, offsetY + 34)

  ctx.fillStyle = '#d1fae5'
  ctx.font = `500 12px ${fontStack}`
  ctx.fillText('24 Jan 2027 · 05.30 WIB (5K 06.00 · 1K 07.00)', stubX - 28, offsetY + 62)
  ctx.textAlign = 'left'

  // Participant Name & Booking Code row
  const rowY = offsetY + 132
  ctx.fillStyle = '#526b61'
  ctx.font = `600 12px ${fontStack}`
  ctx.fillText('NAMA PEMEGANG TIKET', offsetX + 32, rowY)

  ctx.fillStyle = '#07261b'
  ctx.font = `700 28px ${fontStack}`
  ctx.fillText(fitText(ctx, p.fullName, mainW - 260), offsetX + 32, rowY + 34)

  // Booking Code box on top-right of body
  const pnrBoxW = 196
  const pnrBoxX = stubX - pnrBoxW - 28
  drawRoundedRect(ctx, pnrBoxX, rowY - 14, pnrBoxW, 62, 10)
  ctx.fillStyle = '#eef6f1'
  ctx.fill()
  ctx.strokeStyle = '#d5e5dc'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = '#526b61'
  ctx.font = `600 11px ${fontStack}`
  ctx.textAlign = 'center'
  ctx.fillText('KODE BOOKING (PNR)', pnrBoxX + pnrBoxW / 2, rowY + 8)

  ctx.fillStyle = '#04291d'
  ctx.font = `800 20px ${fontStack}`
  ctx.fillText(order.bookingCode, pnrBoxX + pnrBoxW / 2, rowY + 36)
  ctx.textAlign = 'left'

  // 4-Column Specification Bar
  const specY = offsetY + 206
  const specW = mainW - 60
  drawRoundedRect(ctx, offsetX + 32, specY, specW, 88, 12)
  ctx.fillStyle = '#f5faf7'
  ctx.fill()
  ctx.strokeStyle = '#d5e5dc'
  ctx.lineWidth = 1.5
  ctx.stroke()

  const colW = specW / 4
  const specs = [
    { label: 'NO. E-TICKET', value: p.ticketNumber ?? '-' },
    { label: 'KATEGORI LARI', value: p.categoryName ?? order.categoryName },
    { label: 'UKURAN JERSEY', value: p.jerseySize },
    { label: 'ALOKASI BIB', value: `${p.assignedBibNumber ?? 'TERBIT'} (${p.bibName})` },
  ]

  specs.forEach((item, colIdx) => {
    const cx = offsetX + 32 + colIdx * colW + 16
    if (colIdx > 0) {
      ctx.beginPath()
      ctx.moveTo(offsetX + 32 + colIdx * colW, specY + 14)
      ctx.lineTo(offsetX + 32 + colIdx * colW, specY + 74)
      ctx.strokeStyle = '#d5e5dc'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    ctx.fillStyle = '#526b61'
    ctx.font = `600 11px ${fontStack}`
    ctx.fillText(item.label, cx, specY + 32)

    ctx.fillStyle = '#07261b'
    ctx.font = `700 15px ${fontStack}`
    ctx.fillText(fitText(ctx, item.value, colW - 24), cx, specY + 60)
  })

  // Footer Race Pack Info
  ctx.fillStyle = '#375046'
  ctx.font = `600 13px ${fontStack}`
  ctx.fillText('Pengambilan Race Pack & Perlengkapan (Jersey, BIB & Lainnya):', offsetX + 32, offsetY + 330)

  ctx.fillStyle = '#07261b'
  ctx.font = `600 13px ${fontStack}`
  ctx.fillText(
    fitText(ctx, DEFAULT_EVENT_INFO.racePackLocation, mainW - 64),
    offsetX + 32,
    offsetY + 352,
  )

  ctx.fillStyle = '#526b61'
  ctx.font = `500 12px ${fontStack}`
  ctx.fillText(
    `Pemesan: ${order.buyer.fullName} · Order ID: ${order.orderId}`,
    offsetX + 32,
    offsetY + 378,
  )

  ctx.fillStyle = '#526b61'
  ctx.font = `500 11.5px ${fontStack}`
  ctx.fillText(
    'Wajib bawa ID asli tgl 23 Jan (tidak buka di hari-H) · Peserta wajib kondisi sehat.',
    offsetX + 32,
    offsetY + 398,
  )

  // Perforated vertical divider line
  ctx.save()
  ctx.setLineDash([8, 6])
  ctx.beginPath()
  ctx.moveTo(stubX, offsetY + 18)
  ctx.lineTo(stubX, offsetY + cardHeight - 18)
  ctx.strokeStyle = '#9ec4ae'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  // QR Code Box inside Right Stub
  const qrPayload = p.ticketQrPayload || `${order.bookingCode}-${p.assignedBibNumber}`
  const matrix = generateQrMatrix(qrPayload)
  const stubCenterX = stubX + (cardWidth - mainW) / 2
  const qrBoxSize = 212
  const qrBoxX = stubCenterX - qrBoxSize / 2
  const qrBoxY = offsetY + 64

  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 14)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.strokeStyle = '#c5dfd0'
  ctx.lineWidth = 1.5
  ctx.stroke()

  const qrPad = 18
  const cellSize = (qrBoxSize - qrPad * 2) / QR_GRID_SIZE
  ctx.fillStyle = '#04291d'
  for (let r = 0; r < QR_GRID_SIZE; r++) {
    const row = matrix[r]
    if (!row) continue
    for (let c = 0; c < QR_GRID_SIZE; c++) {
      if (row[c]) {
        ctx.fillRect(
          qrBoxX + qrPad + c * cellSize,
          qrBoxY + qrPad + r * cellSize,
          Math.ceil(cellSize),
          Math.ceil(cellSize),
        )
      }
    }
  }

  // BIB Pill & Verified label below QR
  ctx.textAlign = 'center'
  ctx.fillStyle = '#04291d'
  ctx.font = `800 18px ${fontStack}`
  ctx.fillText(p.assignedBibNumber ?? 'TERBIT', stubCenterX, qrBoxY + qrBoxSize + 36)

  drawRoundedRect(ctx, stubCenterX - 78, qrBoxY + qrBoxSize + 50, 156, 30, 15)
  ctx.fillStyle = '#dcfce7'
  ctx.fill()
  ctx.fillStyle = '#0d6e42'
  ctx.font = `700 12px ${fontStack}`
  ctx.fillText('E-TICKET RESMI', stubCenterX, qrBoxY + qrBoxSize + 70)

  ctx.fillStyle = '#526b61'
  ctx.font = `500 11px ${fontStack}`
  ctx.fillText('Scan saat ambil Race Pack', stubCenterX, qrBoxY + qrBoxSize + 102)
  ctx.textAlign = 'left'

  ctx.restore()

  // Circular tear notches on top & bottom of perforation
  ctx.fillStyle = '#eef4f0'
  ctx.beginPath()
  ctx.arc(stubX, offsetY, 12, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(stubX, offsetY + cardHeight, 12, 0, Math.PI * 2)
  ctx.fill()
}

function triggerCanvasPngDownload(canvas: HTMLCanvasElement, filename: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '-')
  if (typeof canvas.toBlob === 'function') {
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = safeName
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'image/png')
    return
  }

  const dataUrl = canvas.toDataURL('image/png')
  const link = document.createElement('a')
  link.href = dataUrl
  link.download = safeName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

/**
 * Downloads a crisp high-resolution PNG E-Ticket for a single participant.
 */
export function downloadIndividualETicketPng(
  order: RegistrationOrder,
  participant: ParticipantBio,
  ticketIndex: number,
): void {
  const pad = 28
  const cardW = 1140
  const cardH = 420
  const scale = 2

  const canvas = document.createElement('canvas')
  canvas.width = (cardW + pad * 2) * scale
  canvas.height = (cardH + pad * 2) * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.scale(scale, scale)
  ctx.fillStyle = '#eef4f0'
  ctx.fillRect(0, 0, cardW + pad * 2, cardH + pad * 2)

  drawSingleTicketCard(
    ctx,
    order,
    participant,
    ticketIndex,
    order.participants.length,
    pad,
    pad,
    cardW,
    cardH,
  )

  const bibSlug = participant.assignedBibNumber || `T${ticketIndex + 1}`
  triggerCanvasPngDownload(canvas, `ETicket-${order.bookingCode}-${bibSlug}.png`)
}

/**
 * Downloads a crisp high-resolution combined PNG E-Ticket sheet containing ALL participants in the booking.
 */
export function downloadAllETicketsPng(order: RegistrationOrder): void {
  const count = order.participants.length
  if (count === 0) return
  if (count === 1 && order.participants[0]) {
    downloadIndividualETicketPng(order, order.participants[0], 0)
    return
  }

  const pad = 28
  const gap = 24
  const cardW = 1140
  const cardH = 420
  const scale = 2
  const totalHeight = pad * 2 + count * cardH + (count - 1) * gap

  const canvas = document.createElement('canvas')
  canvas.width = (cardW + pad * 2) * scale
  canvas.height = totalHeight * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.scale(scale, scale)
  ctx.fillStyle = '#eef4f0'
  ctx.fillRect(0, 0, cardW + pad * 2, totalHeight)

  order.participants.forEach((p, idx) => {
    const y = pad + idx * (cardH + gap)
    drawSingleTicketCard(ctx, order, p, idx, count, pad, y, cardW, cardH)
  })

  triggerCanvasPngDownload(canvas, `ETicket-${order.bookingCode}-${count}-Tiket.png`)
}
