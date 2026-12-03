import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { checkRateLimit, getClientIp } from './securityGuard.mjs'

const QR_GRID_SIZE = 21
const PAGE_W = 595.28
const PAGE_H = 841.89
const DOWNLOAD_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000 // 180 days (covers Race Day & archive)
const MAX_DECOMPRESSED_BYTES = 32_768

// Per-process ephemeral fallback key ONLY for local unconfigured dev (never used on Vercel/production)
const localDevFallbackSecret = crypto.randomBytes(32)

function getRealSecretCandidate(raw) {
  const clean = String(raw ?? '').trim()
  if (
    !clean ||
    clean.length < 6 ||
    clean.includes('xxxx') ||
    clean.startsWith('ganti-dengan-') ||
    clean.startsWith('re_isi_')
  ) {
    return ''
  }
  return clean
}

function resolveDownloadSigningKey(env = {}) {
  const candidates = [
    getRealSecretCandidate(env.ADMIN_SESSION_SECRET),
    getRealSecretCandidate(env.ADMIN_PIN),
    getRealSecretCandidate(env.SMTP_PASS),
    getRealSecretCandidate(env.RESEND_API_KEY),
  ].filter(Boolean)

  if (candidates.length > 0) {
    return crypto
      .createHash('sha256')
      .update(`jtown-eticket-download-key:v1:${candidates[0]}`, 'utf-8')
      .digest()
  }

  const isProd = env.VERCEL === '1' || env.NODE_ENV === 'production'
  if (isProd) {
    return null
  }
  return localDevFallbackSecret
}

/**
 * Creates an HMAC-SHA256 signed, deflate-compressed base64url token containing
 * the validated E-Ticket order so recipients can download the official PDF
 * straight from their email on any device without requiring a server database.
 */
export function createETicketDownloadToken(order, env = {}, nowMs = Date.now()) {
  const signingKey = resolveDownloadSigningKey(env)
  if (!signingKey) return ''

  const compactPayload = {
    v: 1,
    exp: nowMs + DOWNLOAD_TOKEN_TTL_MS,
    b: order.bookingCode,
    o: order.orderId,
    n: order.buyerName,
    a: order.totalAmount,
    d: order.paidAt,
    c: order.channelName,
    p: order.participants.map((p) => ({
      fn: p.fullName,
      bn: p.bibName,
      g: p.gender,
      bt: p.bloodType,
      cn: p.categoryName,
      js: p.jerseySize,
      tn: p.ticketNumber,
      ab: p.assignedBibNumber,
    })),
  }

  const compressed = zlib.deflateRawSync(Buffer.from(JSON.stringify(compactPayload), 'utf-8'))
  const payloadB64 = compressed.toString('base64url')
  const sigB64 = crypto
    .createHmac('sha256', signingKey)
    .update(payloadB64, 'utf-8')
    .digest('base64url')

  return `${payloadB64}.${sigB64}`
}

/**
 * Verifies the HMAC-SHA256 signature BEFORE decompressing to prevent tampering and zip-bombs.
 */
export function verifyETicketDownloadToken(token, env = {}, nowMs = Date.now()) {
  if (!token || typeof token !== 'string' || token.length > 4096) {
    return { ok: false, error: 'Token unduhan E-Ticket tidak valid.' }
  }

  const signingKey = resolveDownloadSigningKey(env)
  if (!signingKey) {
    return { ok: false, error: 'Kunci verifikasi server belum dikonfigurasi.' }
  }

  const parts = token.split('.')
  if (parts.length !== 2) {
    return { ok: false, error: 'Format token E-Ticket tidak dikenali.' }
  }

  const [payloadB64, sigB64] = parts
  if (!payloadB64 || !sigB64) {
    return { ok: false, error: 'Token E-Ticket rusak.' }
  }

  const expectedSig = crypto
    .createHmac('sha256', signingKey)
    .update(payloadB64, 'utf-8')
    .digest()

  let actualSig
  try {
    actualSig = Buffer.from(sigB64, 'base64url')
  } catch {
    return { ok: false, error: 'Tanda tangan token tidak valid.' }
  }

  if (
    actualSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(actualSig, expectedSig)
  ) {
    return { ok: false, error: 'Tanda tangan keamanan E-Ticket tidak sah.' }
  }

  let parsed
  try {
    const rawBuf = zlib.inflateRawSync(Buffer.from(payloadB64, 'base64url'), {
      maxOutputLength: MAX_DECOMPRESSED_BYTES,
    })
    parsed = JSON.parse(rawBuf.toString('utf-8'))
  } catch {
    return { ok: false, error: 'Data token E-Ticket tidak dapat dibaca.' }
  }

  if (!parsed || parsed.v !== 1 || typeof parsed.exp !== 'number' || parsed.exp <= nowMs) {
    return { ok: false, error: 'Tautan unduhan E-Ticket telah kedaluwarsa.' }
  }

  if (!Array.isArray(parsed.p) || parsed.p.length < 1 || parsed.p.length > 10) {
    return { ok: false, error: 'Data peserta pada token tidak valid.' }
  }

  const order = {
    bookingCode: String(parsed.b ?? ''),
    orderId: String(parsed.o ?? ''),
    buyerName: String(parsed.n ?? ''),
    totalAmount: Number(parsed.a) || 0,
    paidAt: String(parsed.d ?? ''),
    channelName: String(parsed.c ?? 'QRIS Statis Resmi JTOWN'),
    participants: parsed.p.map((item) => ({
      fullName: String(item.fn ?? ''),
      bibName: String(item.bn ?? ''),
      gender: item.g === 'Perempuan' ? 'Perempuan' : 'Laki-laki',
      bloodType: String(item.bt ?? 'Tidak Tahu'),
      categoryName: String(item.cn ?? 'Fun Run 5K'),
      jerseySize: String(item.js ?? '-'),
      ticketNumber: String(item.tn ?? '-'),
      assignedBibNumber: String(item.ab ?? 'TERBIT'),
    })),
  }

  return { ok: true, order }
}

/**
 * Deterministic 21x21 QR matrix identical to frontend `generateQrMatrix`.
 */
export function generateServerQrMatrix(payload) {
  const matrix = Array.from({ length: QR_GRID_SIZE }, () =>
    Array.from({ length: QR_GRID_SIZE }, () => false),
  )

  const drawFinder = (startR, startC) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4
        matrix[startR + r][startC + c] = isBorder || isCenter
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(0, QR_GRID_SIZE - 7)
  drawFinder(QR_GRID_SIZE - 7, 0)

  let hash = 2166136261
  const text = String(payload ?? '')
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  for (let r = 0; r < QR_GRID_SIZE; r++) {
    for (let c = 0; c < QR_GRID_SIZE; c++) {
      const inTopLeft = r < 8 && c < 8
      const inTopRight = r < 8 && c >= QR_GRID_SIZE - 8
      const inBottomLeft = r >= QR_GRID_SIZE - 8 && c < 8
      if (inTopLeft || inTopRight || inBottomLeft) continue

      const bit = ((hash >>> ((r * 7 + c) % 24)) ^ (r * 3 + c * 5)) & 1
      matrix[r][c] = bit === 1
    }
  }

  return matrix
}

function sanitizePdfText(raw, maxLen = 90) {
  const normalized = String(raw ?? '')
    .replace(/[–—]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/·/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim()
    .slice(0, maxLen)

  return normalized
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
}

function truncateChars(str, maxChars) {
  const clean = String(str ?? '').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(1, maxChars - 3))}...`
}

function hexToRgbPdf(hex) {
  const h = hex.replace('#', '')
  const r = (parseInt(h.slice(0, 2), 16) / 255).toFixed(3)
  const g = (parseInt(h.slice(2, 4), 16) / 255).toFixed(3)
  const b = (parseInt(h.slice(4, 6), 16) / 255).toFixed(3)
  return `${r} ${g} ${b}`
}

function estimateTextWidth(text, fontSize, isCourier = false) {
  const str = String(text ?? '')
  if (isCourier) return str.length * fontSize * 0.6
  return str.length * fontSize * 0.53
}

/**
 * Generates a crisp, multi-participant Boarding-Pass E-Ticket PDF 1.4 Buffer
 * using zero external dependencies (works natively on Vercel & Node 22/24).
 */
export function generateETicketPdfBuffer(order) {
  const ticketsPerPage = 3
  const totalTickets = order.participants.length
  const totalPages = Math.max(1, Math.ceil(totalTickets / ticketsPerPage))
  const pageStreams = []

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const ops = []
    const fillHex = (hex) => ops.push(`${hexToRgbPdf(hex)} rg`)
    const strokeHex = (hex) => ops.push(`${hexToRgbPdf(hex)} RG`)
    const rectTop = (x, yTop, w, h, mode = 'f') => {
      const yPdf = (PAGE_H - yTop - h).toFixed(2)
      ops.push(`${x.toFixed(2)} ${yPdf} ${w.toFixed(2)} ${h.toFixed(2)} re ${mode}`)
    }
    const textTop = (fontAlias, size, x, yTopBaseline, rawText) => {
      const yPdf = (PAGE_H - yTopBaseline).toFixed(2)
      ops.push(`BT /${fontAlias} ${size} Tf ${x.toFixed(2)} ${yPdf} Td (${sanitizePdfText(rawText, 120)}) Tj ET`)
    }
    const textCenteredTop = (fontAlias, size, centerX, yTopBaseline, rawText, isCourier = false) => {
      const w = estimateTextWidth(rawText, size, isCourier)
      textTop(fontAlias, size, centerX - w / 2, yTopBaseline, rawText)
    }

    // Soft mint page background
    fillHex('#f2f7f4')
    rectTop(0, 0, PAGE_W, PAGE_H, 'f')

    // Top Document Header Strip
    fillHex('#04291d')
    rectTop(30, 24, PAGE_W - 60, 42, 'f')
    fillHex('#86efac')
    textTop('F2', 8, 44, 41, 'DOKUMEN E-TICKET RESMI & VOUCHER PENGAMBILAN RACE PACK')
    fillHex('#ffffff')
    textTop('F2', 12, 44, 57, `JTOWN SUPERHERO RUN 2027  -  Kode Booking: ${order.bookingCode}`)
    fillHex('#d1fae5')
    const pageLabel = `Hal. ${pageIdx + 1}/${totalPages}`
    textTop('F1', 8.5, PAGE_W - 44 - estimateTextWidth(pageLabel, 8.5), 54, pageLabel)

    const slice = order.participants.slice(
      pageIdx * ticketsPerPage,
      (pageIdx + 1) * ticketsPerPage,
    )

    slice.forEach((p, localIdx) => {
      const globalIdx = pageIdx * ticketsPerPage + localIdx
      const cardX = 30
      const cardY = 82 + localIdx * 242
      const cardW = PAGE_W - 60 // 535.28
      const cardH = 226
      const stubW = 142
      const mainW = cardW - stubW
      const stubX = cardX + mainW

      // Main white card body
      fillHex('#ffffff')
      rectTop(cardX, cardY, cardW, cardH, 'f')

      // Right stub subtle mint surface
      fillHex('#f3f9f5')
      rectTop(stubX, cardY, stubW, cardH, 'f')

      // Dark emerald header bar on left main section
      fillHex('#04291d')
      rectTop(cardX, cardY, mainW, 46, 'f')

      fillHex('#86efac')
      textTop('F2', 7.5, cardX + 16, cardY + 18, 'E-TICKET RESMI - JTOWN SUPERHERO RUN 2027')
      fillHex('#ffffff')
      textTop('F2', 10.5, cardX + 16, cardY + 36, 'Minggu, 24 Jan 2027 | Gate 05.30 WIB (5K 06.00 / 1K 07.00)')

      const seqText = `TIKET ${globalIdx + 1} DARI ${totalTickets}`
      fillHex('#bbf7d0')
      textTop('F3', 8, stubX - 14 - estimateTextWidth(seqText, 8, true), cardY + 19, seqText)

      // Holder Name & Booking Code Box
      fillHex('#526b61')
      textTop('F2', 7, cardX + 16, cardY + 64, 'NAMA PEMEGANG TIKET')
      fillHex('#07261b')
      textTop('F2', 14.5, cardX + 16, cardY + 84, truncateChars(p.fullName, 26))

      // PNR Box on top-right of main body
      const pnrW = 112
      const pnrX = stubX - pnrW - 14
      fillHex('#eef6f1')
      strokeHex('#c8ddd1')
      ops.push('0.8 w')
      rectTop(pnrX, cardY + 54, pnrW, 38, 'B')
      fillHex('#526b61')
      textCenteredTop('F2', 6.5, pnrX + pnrW / 2, cardY + 66, 'KODE BOOKING (PNR)')
      fillHex('#04291d')
      textCenteredTop('F3', 11, pnrX + pnrW / 2, cardY + 83, order.bookingCode, true)

      // 4-Column Specification Bar
      const specX = cardX + 16
      const specY = cardY + 102
      const specW = mainW - 30
      const specH = 48
      fillHex('#f5faf7')
      strokeHex('#d5e5dc')
      ops.push('0.8 w')
      rectTop(specX, specY, specW, specH, 'B')

      const colW = specW / 4
      const specs = [
        { label: 'NO. E-TICKET', val: truncateChars(p.ticketNumber, 15), courier: true },
        { label: 'KATEGORI LARI', val: truncateChars(p.categoryName, 16), courier: false },
        { label: 'JERSEY', val: truncateChars(p.jerseySize, 10), courier: false },
        {
          label: 'ALOKASI BIB',
          val: truncateChars(`${p.assignedBibNumber} (${p.bibName})`, 16),
          courier: true,
        },
      ]

      specs.forEach((s, cIdx) => {
        const cx = specX + cIdx * colW
        if (cIdx > 0) {
          strokeHex('#d5e5dc')
          ops.push('0.6 w')
          ops.push(
            `${cx.toFixed(2)} ${(PAGE_H - (specY + 8)).toFixed(2)} m ${cx.toFixed(2)} ${(PAGE_H - (specY + specH - 8)).toFixed(2)} l S`,
          )
        }
        fillHex('#526b61')
        textTop('F2', 6.5, cx + 8, specY + 17, s.label)
        fillHex('#07261b')
        textTop(s.courier ? 'F3' : 'F2', 8, cx + 8, specY + 35, s.val)
      })

      // Race Pack Pickup Instructions Footer
      fillHex('#375046')
      textTop(
        'F2',
        7.5,
        cardX + 16,
        cardY + 168,
        'Pengambilan Race Pack & Perlengkapan (Jersey, BIB & Lainnya):',
      )
      fillHex('#526b61')
      textTop(
        'F1',
        7.5,
        cardX + 16,
        cardY + 181,
        'JTOWN Food & Entertainment Center - HANYA Sabtu, 23 Januari 2027 (10.00-20.00 WIB)',
      )
      textTop(
        'F1',
        7,
        cardX + 16,
        cardY + 196,
        truncateChars(`Pemesan: ${order.buyerName}  |  Order ID: ${order.orderId}`, 66),
      )
      textTop(
        'F1',
        6.6,
        cardX + 16,
        cardY + 210,
        'Wajib bawa E-Ticket & ID asli (tidak buka saat hari-H) | Peserta wajib dalam kondisi sehat.',
      )

      // Perforated vertical divider line
      ops.push('q [4 3] 0 d 1 w')
      strokeHex('#9ec4ae')
      ops.push(
        `${stubX.toFixed(2)} ${(PAGE_H - (cardY + 8)).toFixed(2)} m ${stubX.toFixed(2)} ${(PAGE_H - (cardY + cardH - 8)).toFixed(2)} l S Q`,
      )

      // QR Code inside Right Stub
      const stubCenterX = stubX + stubW / 2
      const qrBoxSize = 104
      const qrBoxX = stubCenterX - qrBoxSize / 2
      const qrBoxY = cardY + 18
      fillHex('#ffffff')
      strokeHex('#c5dfd0')
      ops.push('0.8 w')
      rectTop(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 'B')

      const qrPayload = `JTOWN2027|BOOK:${order.bookingCode}|ETK:${p.ticketNumber}|BIB:${p.assignedBibNumber}`
      const matrix = generateServerQrMatrix(qrPayload)
      const qrPad = 8
      const cell = (qrBoxSize - qrPad * 2) / QR_GRID_SIZE
      fillHex('#04291d')
      for (let r = 0; r < QR_GRID_SIZE; r++) {
        for (let c = 0; c < QR_GRID_SIZE; c++) {
          if (matrix[r][c]) {
            rectTop(qrBoxX + qrPad + c * cell, qrBoxY + qrPad + r * cell, cell + 0.15, cell + 0.15, 'f')
          }
        }
      }

      // BIB Number & Official Pill below QR (NO LUNAS badge)
      fillHex('#04291d')
      textCenteredTop('F3', 11, stubCenterX, qrBoxY + qrBoxSize + 19, p.assignedBibNumber, true)

      const pillW = 92
      fillHex('#dcfce7')
      rectTop(stubCenterX - pillW / 2, qrBoxY + qrBoxSize + 27, pillW, 17, 'f')
      fillHex('#0d6e42')
      textCenteredTop('F2', 7, stubCenterX, qrBoxY + qrBoxSize + 38, 'E-TICKET RESMI')

      fillHex('#526b61')
      textCenteredTop('F1', 6.5, stubCenterX, qrBoxY + qrBoxSize + 56, 'Scan saat ambil Race Pack')

      // Card outer border
      strokeHex('#b3cebf')
      ops.push('1.1 w')
      rectTop(cardX, cardY, cardW, cardH, 'S')
    })

    // Page footer note
    fillHex('#526b61')
    textCenteredTop(
      'F1',
      7.5,
      PAGE_W / 2,
      PAGE_H - 18,
      'JTOWN Superhero Run 2027  -  info@jtown.id  -  Simpan PDF E-Ticket ini di ponsel Anda',
    )

    pageStreams.push(ops.join('\n'))
  }

  // Assemble valid PDF 1.4 object table
  // Object IDs:
  // 1: Catalog
  // 2: Pages
  // 3: Font Helvetica (F1)
  // 4: Font Helvetica-Bold (F2)
  // 5: Font Courier-Bold (F3)
  // For each page i (0..totalPages-1):
  //   pageObjId = 6 + i * 2
  //   contentObjId = 7 + i * 2
  const objects = []
  const pageObjIds = []

  for (let i = 0; i < totalPages; i++) {
    pageObjIds.push(6 + i * 2)
  }

  objects.push({ id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' })
  objects.push({
    id: 2,
    body: `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>`,
  })
  objects.push({ id: 3, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' })
  objects.push({ id: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>' })
  objects.push({ id: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>' })

  for (let i = 0; i < totalPages; i++) {
    const pageId = 6 + i * 2
    const contentId = 7 + i * 2
    const streamStr = pageStreams[i] ?? ''
    const streamByteLen = Buffer.byteLength(streamStr, 'latin1')

    objects.push({
      id: pageId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentId} 0 R >>`,
    })
    objects.push({
      id: contentId,
      body: `<< /Length ${streamByteLen} >>\nstream\n${streamStr}\nendstream`,
    })
  }

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'
  const offsets = [0]

  for (const obj of objects) {
    offsets[obj.id] = Buffer.byteLength(pdf, 'latin1')
    pdf += `${obj.id} 0 obj\n${obj.body}\nendobj\n`
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1')
  const totalObjCount = objects.length + 1
  pdf += `xref\n0 ${totalObjCount}\n`
  pdf += '0000000000 65535 f \n'
  for (let id = 1; id < totalObjCount; id++) {
    const off = String(offsets[id] ?? 0).padStart(10, '0')
    pdf += `${off} 00000 n \n`
  }

  pdf += `trailer\n<< /Size ${totalObjCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

/**
 * Shared HTTP handler logic for GET /api/download-eticket?token=...
 */
export function processDownloadETicketRequest(env, tokenParam, meta = {}) {
  const ip = getClientIp(meta.headers, meta.remoteAddress)
  const limit = checkRateLimit('eticket-pdf-dl', ip, 30, 5 * 60 * 1000)
  if (!limit.allowed) {
    return {
      status: 429,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': String(limit.retryAfterSec),
      },
      body: Buffer.from(
        `Terlalu banyak unduhan. Silakan coba lagi dalam ${limit.retryAfterSec} detik.`,
        'utf-8',
      ),
    }
  }

  const verified = verifyETicketDownloadToken(tokenParam, env)
  if (!verified.ok) {
    return {
      status: 403,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
      body: Buffer.from(verified.error, 'utf-8'),
    }
  }

  const pdfBuffer = generateETicketPdfBuffer(verified.order)
  const safeCode = verified.order.bookingCode.replace(/[^A-Z0-9-]/gi, '') || 'JTOWN'
  const filename = `ETicket-${safeCode}-${verified.order.participants.length}-Tiket.pdf`

  return {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(pdfBuffer.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
    body: pdfBuffer,
  }
}
