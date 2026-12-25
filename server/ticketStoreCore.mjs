import crypto from 'node:crypto'
import { dispatchTrustedServerETicketEmail } from './emailCore.mjs'

export const MAX_TICKETS_PER_ORDER = 4
export const MAX_PROOF_BYTES = 512 * 1024 // 512 KB (kompres otomatis dari browser agar hemat kuota 1 GB Supabase Free)
export const OFFICIAL_QRIS_IMAGE_URL = '/images/qris-jtown.jpg'
export const OFFICIAL_QRIS_MERCHANT = 'JTOWN'
export const OFFICIAL_QRIS_SHA256 =
  '87176260366d43bd000afb50b83ab46a78d72d752a277411f9e0cf0c8ed4320b'

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g
const HTML_TAGS_REGEX = /<[^>]*>/g
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
const STRICT_ORDER_ID_REGEX = /^JTR-\d{4}-\d{3,6}-[A-Z0-9]{3,8}$/

export const GIVEAWAY_SERVER_CONFIG = {
  code: 'JTOWNRUN1',
  codes: ['JTOWNRUN1', 'JTOWNRUN2'],
  promoPeriodLabel: '6–8 Des 2026',
  announcementLabel: '9 Des 2026',
  totalSlots: 2,
  activeFrom: '2026-12-09T00:00',
  activeUntil: '2027-01-10T23:59',
}

export const NATAL_PROMO_SERVER_CONFIG = {
  id: 'natal-promo',
  label: 'Promo Natal & Tahun Baru',
  price: 150000,
  funrunPrice: 160000,
  kiddashPrice: 150000,
  startAt: '2026-12-25T00:00',
  endAt: '2026-12-28T00:00',
  funrunTotalSlots: 50,
  kiddashTotalSlots: 50,
}

export function isServerNatalPromoWindow(nowMs = Date.now()) {
  const start = parseTierDateMs(NATAL_PROMO_SERVER_CONFIG.startAt)
  const end = parseTierDateMs(NATAL_PROMO_SERVER_CONFIG.endAt)
  return nowMs >= start && nowMs < end
}

export const EARLY_BIRD_1_VOUCHER_SERVER_CONFIG = {
  label: 'Voucher Early Bird I (Rp 135.000)',
  price: 135000,
  totalSlots: 13,
  codes: [
    'EB1-7K4M',
    'EB1-9P2X',
    'EB1-3N8W',
    'EB1-5H6Q',
    'EB1-2R9T',
    'EB1-8C4V',
    'EB1-6D3Y',
    'EB1-4F7Z',
    'EB1-9W5N',
    'EB1-2M8K',
    'EB1-5T3G',
    'EB1-7B9P',
    'EB1-4X6J',
  ],
}

function normalizeReferralCode(value) {
  return cleanText(value, 24).toUpperCase()
}

export function normalizeEb1VoucherCode(value) {
  const clean = cleanText(value, 24).toUpperCase().replace(/[^A-Z0-9-]/g, '')
  const alnum = clean.replace(/-/g, '')
  if (alnum.startsWith('EB1') && alnum.length === 7) {
    return `EB1-${alnum.slice(3)}`
  }
  return clean
}

function isOfficialReferralCode(code) {
  return GIVEAWAY_SERVER_CONFIG.codes.includes(normalizeReferralCode(code))
}

export function isOfficialEb1VoucherCode(code) {
  return EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.codes.includes(normalizeEb1VoucherCode(code))
}

function isReferralOrderRow(row) {
  if (!row) return false
  return Boolean(
    row.is_giveaway ||
      row.payment_method === 'giveaway_code' ||
      isOfficialReferralCode(row.promo_code),
  )
}

function isEb1VoucherOrderRow(row) {
  if (!row) return false
  return !isReferralOrderRow(row) && isOfficialEb1VoucherCode(row.promo_code)
}

function isSpecialPromoOrderRow(row) {
  return isReferralOrderRow(row) || isEb1VoucherOrderRow(row)
}

/**
 * MUST stay identical to `createDefaultTiers()` in src/data/defaultConfig.ts
 * (enforced by tests/ticket-war-engine.test.ts test 4) so buyers are charged exactly what the UI shows.
 * 5 official waves for Umum 5K + flat Kids Dash 1K (175k/pack, quota 150).
 */
export const DEFAULT_SERVER_TIERS = [
  {
    id: 'war-ticket',
    name: 'Early Bird I',
    tag: 'EARLY BIRD I',
    description: 'Gelombang Early Bird I 1 hari (5 Des 2026, pk. 21.00–24.00 WIB) kuota terbatas untuk Umum 5K.',
    startAt: '2026-12-05T21:00',
    endAt: '2026-12-06T00:00',
    enabled: true,
    mode: 'auto',
    waveQuota: 25,
    highlightColor: '#0D6E42',
    prices: { funrun: 135000, kiddash: 175000 },
  },
  {
    id: 'early-bird',
    name: 'Early Bird II',
    tag: 'EARLY BIRD II',
    description: 'Gelombang Early Bird II (6–13 Des 2026) kuota 50 tiket Umum 5K (50 kuota dialihkan ke Promo Natal & Tahun Baru).',
    startAt: '2026-12-06T00:00',
    endAt: '2026-12-13T23:59',
    enabled: true,
    mode: 'auto',
    waveQuota: 50,
    highlightColor: '#0F766E',
    prices: { funrun: 155000, kiddash: 175000 },
  },
  {
    id: 'presales',
    name: 'Presales',
    tag: 'PRESALES',
    description: 'Gelombang Presales (14–26 Des 2026) kuota 100 tiket Umum 5K.',
    startAt: '2026-12-14T00:00',
    endAt: '2026-12-26T23:59',
    enabled: true,
    mode: 'auto',
    waveQuota: 100,
    highlightColor: '#095633',
    prices: { funrun: 185000, kiddash: 175000 },
  },
  {
    id: 'normal',
    name: 'Normal',
    tag: 'NORMAL',
    description: 'Tarif Normal (27 Des 2026 – 5 Jan 2027) kuota 150 tiket Umum 5K.',
    startAt: '2026-12-27T00:00',
    endAt: '2027-01-05T23:59',
    enabled: true,
    mode: 'auto',
    waveQuota: 150,
    highlightColor: '#04291D',
    prices: { funrun: 225000, kiddash: 175000 },
  },
  {
    id: 'normal-2',
    name: 'Gelombang Tambahan',
    tag: 'TAMBAHAN',
    description: 'Gelombang Tambahan tarif Normal (7–10 Jan 2027) dengan kuota ekstra 50 tiket Umum 5K.',
    startAt: '2027-01-07T00:00',
    endAt: '2027-01-10T23:59',
    enabled: true,
    mode: 'auto',
    waveQuota: 50,
    highlightColor: '#04291D',
    prices: { funrun: 225000, kiddash: 175000 },
  },
]

export const DEFAULT_SERVER_CATEGORIES = [
  {
    id: 'funrun',
    name: 'Umum 5K',
    quota: 427,
    salesMode: 'auto',
    openAt: '',
    closeAt: '',
    bibPrefix: 'FR',
    nextBibSeq: 1001,
  },
  {
    id: 'kiddash',
    name: 'Kids Dash 1K',
    quota: 150,
    salesMode: 'auto',
    openAt: '2026-12-05T21:00',
    closeAt: '2027-01-10T23:59',
    bibPrefix: 'KD',
    nextBibSeq: 2001,
  },
]

function cleanText(val, maxLen = 120) {
  if (typeof val !== 'string') return ''
  return val
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(HTML_TAGS_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

function cleanBibName(val, fallback = '') {
  const src = cleanText(val || fallback, 24)
    .toUpperCase()
    .replace(/[^A-Z0-9 .\-']/g, '')
    .trim()
  return src.slice(0, 14) || 'RUNNER'
}

const VALID_ADULT_JERSEY_SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL']
const VALID_KIDS_JERSEY_SIZES = ['Kids S', 'Kids M', 'Kids L', 'Kids XL', 'Kids 2XL']

function normalizeJerseySize(val, catId) {
  const raw = cleanText(val, 24)
  if (catId === 'kiddash') {
    const upper = raw.toUpperCase().replace(/\s+/g, ' ').trim()
    if (upper === 'KIDS S' || upper === 'S') return 'Kids S'
    if (upper === 'KIDS M' || upper === 'M') return 'Kids M'
    if (upper === 'KIDS L' || upper === 'L') return 'Kids L'
    if (upper === 'KIDS XL' || upper === 'XL') return 'Kids XL'
    if (upper === 'KIDS 2XL' || upper === 'KIDS XXL' || upper === '2XL' || upper === 'XXL') return 'Kids 2XL'
    const matched = VALID_KIDS_JERSEY_SIZES.find((s) => s.toUpperCase() === upper)
    return matched || 'Kids M'
  }
  const upper = raw.toUpperCase().replace(/^KIDS\s+/i, '').trim()
  if (upper === 'XXL') return '2XL'
  if (VALID_ADULT_JERSEY_SIZES.includes(upper)) return upper
  return 'M'
}

function cleanEmail(val) {
  if (typeof val !== 'string') return ''
  return val.replace(CONTROL_CHARS_REGEX, '').trim().toLowerCase().slice(0, 120)
}

function cleanPhone(val) {
  if (typeof val !== 'string') return ''
  let d = val.replace(/\D/g, '').slice(0, 15)
  if (d.startsWith('620')) d = `62${d.slice(3)}`
  else if (d.startsWith('08')) d = `62${d.slice(1)}`
  else if (d.startsWith('8') && d.length >= 9) d = `62${d}`
  return d
}

function normalizePersonName(val) {
  return cleanText(val, 120).toLowerCase()
}

function formatIdrSimple(amount) {
  return `Rp ${Math.round(Number(amount) || 0).toLocaleString('id-ID')}`
}

function normalizeBirthDate(val) {
  if (typeof val !== 'string') return ''
  const cleaned = val.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, 16)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return ''
  const dt = new Date(`${cleaned}T00:00:00Z`)
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== cleaned) return ''
  return cleaned
}

function buildDuplicateBiodataError(paymentStatus, matchTarget = 'buyer_contact', matchedName = '') {
  if (paymentStatus === 'PENDING_PROOF') {
    return {
      ok: false,
      code: 'BUYER_HAS_UNVERIFIED_ORDER',
      status: 409,
      error:
        'Email atau No. WhatsApp ini masih memiliki pesanan menunggu pembayaran QRIS (batas waktu 10 menit). Selesaikan pembayaran atau batalkan kunci slot sebelumnya sebelum membuat pesanan baru.',
    }
  }
  return {
    ok: false,
    code: 'DUPLICATE_BIODATA',
    status: 409,
    error: matchedName
      ? `Email atau nomor telepon "${matchedName}" masih memiliki transaksi aktif yang belum diselesaikan.`
      : 'Email atau nomor telepon pemesan masih memiliki transaksi aktif yang belum diselesaikan.',
  }
}

/**
 * Simple concert-style Ticket War rule:
 * Only prevents the same buyer (email or canonical WA phone) from holding multiple UNPAID
 * `PENDING_PROOF` locks simultaneously across different tabs/sessions.
 * Once proof is uploaded (`WAITING_VERIFICATION`) or `PAID` (e.g., parent buying adult ticket first
 * then buying Kids Dash for their child using the exact same name, email, and WA), repeat purchases
 * are cleanly allowed.
 */
function isExpiredHoldBlockedBySchedule(row, state, nowMs) {
  const salesMode = state?.salesMode || 'auto'
  if (salesMode === 'closed' || salesMode === 'coming_soon') return true

  const tiers = Array.isArray(state?.tiers) ? state.tiers : DEFAULT_SERVER_TIERS
  const cats = Array.isArray(state?.categories) ? state.categories : DEFAULT_SERVER_CATEGORIES
  const pricingNow = resolveServerPricing(tiers, salesMode, nowMs)
  const frCat = cats.find((c) => c.id === 'funrun')
  const kdCat = cats.find((c) => c.id === 'kiddash')

  if (
    (row.funrun_qty > 0 &&
      resolveServerCategoryStatus(
        frCat,
        salesMode,
        pricingNow.pricingPhase,
        nowMs,
        pricingNow.activeTier,
        state?.natalPromo,
      ) !== 'OPEN') ||
    (row.kiddash_qty > 0 &&
      resolveServerCategoryStatus(
        kdCat,
        salesMode,
        pricingNow.pricingPhase,
        nowMs,
        pricingNow.activeTier,
        state?.natalPromo,
      ) !== 'OPEN')
  ) {
    return true
  }

  // Also ensure an ALREADY EXPIRED hold from a past wave (e.g. Early Bird I or Promo Natal) cannot resurrect after that wave ended
  if (salesMode === 'auto') {
    const promoEndMs = parseTierDateMs(NATAL_PROMO_SERVER_CONFIG.endAt)
    if (Number(row.promo_kiddash_qty) > 0 && promoEndMs > 0 && nowMs >= promoEndMs) {
      return true
    }
    if (row.funrun_qty > 0 && !isSpecialPromoOrderRow(row)) {
      if (row.tier_id === NATAL_PROMO_SERVER_CONFIG.id) {
        if (promoEndMs > 0 && nowMs >= promoEndMs) return true
      } else {
        const orderWave = tiers.find((t) => t.id === row.tier_id)
        if (orderWave && getServerTierMode(orderWave) === 'auto') {
          const waveEndMs = parseTierDateMs(orderWave.endAt)
          if (waveEndMs > 0 && nowMs >= waveEndMs) {
            return true
          }
        }
      }
    }
  }
  return false
}

function findBiodataConflict(orders, candidate, nowMs, excludeOrderId = null) {
  const candBuyerEmail = cleanEmail(candidate.buyerEmail)
  const candBuyerPhone = cleanPhone(candidate.buyerPhone)

  for (const row of orders) {
    if (excludeOrderId && row.order_id === excludeOrderId) continue
    const isUnexpiredPending = row.payment_status === 'PENDING_PROOF' && Date.parse(row.expires_at) > nowMs
    if (!isUnexpiredPending) continue

    const exBuyerEmail = cleanEmail(row.buyer_email)
    const exBuyerPhone = cleanPhone(row.buyer_phone)
    if (
      (candBuyerEmail && exBuyerEmail && candBuyerEmail === exBuyerEmail) ||
      (candBuyerPhone.length >= 9 && exBuyerPhone.length >= 9 && candBuyerPhone === exBuyerPhone)
    ) {
      return {
        paymentStatus: row.payment_status,
        matchTarget: 'buyer_contact',
        matchedName: candBuyerEmail || candBuyerPhone,
      }
    }
  }
  return null
}

function maskPhone(phone) {
  const p = String(phone ?? '')
  if (p.length <= 6) return p
  return `${p.slice(0, 4)}••••${p.slice(-3)}`
}

function maskEmail(email) {
  const str = String(email ?? '').trim()
  const at = str.indexOf('@')
  if (at <= 0) return ''
  const local = str.slice(0, at)
  const domain = str.slice(at)
  return `${local.slice(0, Math.min(2, local.length))}***${domain}`
}

function maskSenderName(name) {
  const str = String(name ?? '').trim()
  if (!str) return undefined
  if (str.length <= 3) return `${str[0]}**`
  return `${str.slice(0, 2)}***${str.slice(-1)}`
}

function maskEmailsInText(text) {
  return String(text ?? '').replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    (em) => maskEmail(em) || '***',
  )
}

function randomCode(len = 6) {
  const alpha = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const bytes = crypto.randomBytes(len)
  let out = ''
  for (let i = 0; i < len; i++) {
    out += alpha[bytes[i] % alpha.length]
  }
  return out
}

/**
 * Validates raw image magic bytes (`image/jpeg`, `image/png`, `image/webp`).
 * Rejects disguised PDFs, HTML, SVGs, or executables.
 */
export function detectImageMagicMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12 || buf.length > MAX_PROOF_BYTES) {
    return null
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png'
  }
  // WebP: RIFF .... WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

/** Validates raw payment proof buffer size, magic MIME bytes, SHA-256 hash, and builds safe storage filename. */
function prepareProofImagePayload({ orderId, paymentUniqueId, imageBuffer, nowMs }) {
  const buf = imageBuffer
  if (!Buffer.isBuffer(buf) || buf.length > MAX_PROOF_BYTES) {
    return {
      ok: false,
      status: buf && buf.length > MAX_PROOF_BYTES ? 413 : 400,
      error: 'Ukuran gambar bukti bayar maksimal 512 KB (otomatis dikompres saat pilih foto dari HP).',
    }
  }
  const mimeType = detectImageMagicMime(buf)
  if (!mimeType) {
    return {
      ok: false,
      status: 400,
      error: 'Format file bukti bayar harus berupa gambar JPG, PNG, atau WebP asli.',
    }
  }
  const proofHash = crypto.createHash('sha256').update(buf).digest('hex')
  const enforceUniqueProof = buf.length >= 256
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg'
  const safeOrderSegment = String(orderId || '').replace(/[^A-Za-z0-9_-]/g, '')
  const safePaySegment = paymentUniqueId
    ? String(paymentUniqueId).replace(/[^A-Za-z0-9_-]/g, '')
    : 'PAY'
  const storageNonce = crypto.randomBytes(4).toString('hex')
  const storagePath = `${safeOrderSegment}-${safePaySegment}-${nowMs}-${storageNonce}.${ext}`
  return {
    ok: true,
    buf,
    mimeType,
    proofHash,
    enforceUniqueProof,
    safeOrderSegment,
    ext,
    storageNonce,
    storagePath,
  }
}

function parseTierDateMs(localIso) {
  const str = String(localIso ?? '').trim()
  if (!str) return 0
  if (str.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(str)) {
    return Date.parse(str)
  }
  return Date.parse(`${str}:00+07:00`) || Date.parse(str) || 0
}

function getServerTierMode(tier) {
  if (tier?.mode === 'manual_open' || tier?.mode === 'manual_closed' || tier?.mode === 'auto') {
    return tier.mode
  }
  return tier?.enabled === false ? 'manual_closed' : 'auto'
}

function normalizeOfficialTiers(rawTiers) {
  if (!Array.isArray(rawTiers) || rawTiers.length !== DEFAULT_SERVER_TIERS.length) return null
  let hasManualOpen = false
  return DEFAULT_SERVER_TIERS.map((def, idx) => {
    const incoming = rawTiers.find((t) => t && t.id === def.id) ?? rawTiers[idx] ?? def
    let mode = getServerTierMode(incoming)
    if (mode === 'manual_open') {
      if (hasManualOpen) mode = 'auto'
      else hasManualOpen = true
    }
    const startAt = cleanText(String(incoming.startAt ?? ''), 32) || def.startAt
    const endAt = cleanText(String(incoming.endAt ?? ''), 32) || def.endAt
    const funrunPrice = Math.max(0, Math.round(Number(incoming?.prices?.funrun) || 0))
    const kiddashPrice = Math.max(0, Math.round(Number(incoming?.prices?.kiddash) || 0))
    const waveQuota = Math.max(0, Math.round(Number(incoming?.waveQuota ?? def.waveQuota) || 0))
    return {
      id: def.id,
      name: cleanText(String(incoming.name ?? ''), 48) || def.name,
      tag: cleanText(String(incoming.tag ?? ''), 24).toUpperCase() || def.tag,
      description: cleanText(String(incoming.description ?? ''), 140) || def.description,
      startAt,
      endAt,
      enabled: mode !== 'manual_closed',
      mode,
      waveQuota,
      highlightColor: def.highlightColor,
      prices: {
        funrun: funrunPrice,
        kiddash: kiddashPrice,
      },
    }
  })
}

export function resolveServerPricing(tiers, salesMode, nowMs = Date.now()) {
  const sourceTiers =
    Array.isArray(tiers) && tiers.length === DEFAULT_SERVER_TIERS.length ? tiers : DEFAULT_SERVER_TIERS
  const manualOpen = sourceTiers.find((t) => getServerTierMode(t) === 'manual_open') ?? null
  const autoTiers = sourceTiers
    .filter((t) => t && getServerTierMode(t) === 'auto')
    .sort((a, b) => parseTierDateMs(a.startAt) - parseTierDateMs(b.startAt))

  const firstTier = autoTiers[0] ?? DEFAULT_SERVER_TIERS[0]
  const lastTier =
    autoTiers[autoTiers.length - 1] ?? sourceTiers[sourceTiers.length - 1] ?? firstTier

  let pricingPhase
  let resolvedTier
  if (manualOpen) {
    pricingPhase = 'OPEN'
    resolvedTier = manualOpen
  } else {
    const active = autoTiers.find((t) => {
      const start = parseTierDateMs(t.startAt)
      const end = parseTierDateMs(t.endAt)
      return nowMs >= start && nowMs < end
    })

    if (active) {
      pricingPhase = 'OPEN'
      resolvedTier = active
    } else {
      const upcoming = autoTiers.find((t) => parseTierDateMs(t.startAt) > nowMs) ?? null
      if (upcoming) {
        pricingPhase = 'COMING_SOON'
        resolvedTier = upcoming
      } else {
        pricingPhase = 'ENDED'
        resolvedTier = lastTier
      }
    }
  }

  let phase
  if (salesMode === 'coming_soon') phase = 'COMING_SOON'
  else if (salesMode === 'closed') phase = 'CLOSED'
  else if (salesMode === 'open') phase = 'OPEN'
  else phase = pricingPhase === 'COMING_SOON' ? 'COMING_SOON' : pricingPhase === 'ENDED' ? 'CLOSED' : 'OPEN'

  return { phase, pricingPhase, activeTier: resolvedTier }
}

function isServerWaveExhausted(tier) {
  if (!tier) return false
  const cap = Number(tier.waveQuota) || 0
  return cap > 0 && Number(tier.waveConfirmedCount ?? 0) >= cap
}

export function resolveServerCategoryStatus(
  cat,
  globalSalesMode,
  pricingPhase,
  nowMs = Date.now(),
  activeTier = null,
  natalPromo = null,
) {
  if (globalSalesMode === 'closed') return 'CLOSED'
  if (globalSalesMode === 'coming_soon') return 'COMING_SOON'

  const catMode =
    cat?.salesMode === 'manual_open' || cat?.salesMode === 'manual_closed'
      ? cat.salesMode
      : 'auto'

  if (catMode === 'manual_open') return 'OPEN'
  if (catMode === 'manual_closed') return 'CLOSED'
  if (globalSalesMode === 'open') return 'OPEN'

  const openMs = cat?.openAt ? parseTierDateMs(cat.openAt) : 0
  const closeMs = cat?.closeAt ? parseTierDateMs(cat.closeAt) : 0
  if (openMs > 0 || closeMs > 0) {
    if (openMs > 0 && nowMs < openMs) return 'COMING_SOON'
    if (closeMs > 0 && nowMs >= closeMs) return 'CLOSED'
    return 'OPEN'
  }

  if (pricingPhase === 'COMING_SOON') return 'COMING_SOON'
  if (pricingPhase === 'ENDED') return 'CLOSED'
  if (cat?.id === 'funrun') {
    const promoHasSeats =
      isServerNatalPromoWindow(nowMs) && (natalPromo?.funrunRemainingSlots ?? 0) > 0
    if (!promoHasSeats && isServerWaveExhausted(activeTier)) return 'CLOSED'
  }
  return 'OPEN'
}

function getPaymentInfoFromEnv(env = {}) {
  const holdMinutes = Math.max(1, Math.min(60, Number(env.PAYMENT_HOLD_MINUTES) || 10))
  return {
    mandiriAccountNumber: 'QRIS STATIS JTOWN',
    mandiriAccountHolder: OFFICIAL_QRIS_MERCHANT,
    // Lock strictly to local SHA-256 verified QRIS asset (prevent external hijack URL override)
    qrisImageUrl: OFFICIAL_QRIS_IMAGE_URL,
    qrisSha256: OFFICIAL_QRIS_SHA256,
    qrisMerchantName: OFFICIAL_QRIS_MERCHANT,
    holdMinutes,
  }
}

function isSupabaseConfigured(env = {}) {
  const url = String(env.SUPABASE_URL ?? '').trim()
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  return Boolean(
    url.startsWith('https://') &&
      !url.includes('project-anda') &&
      key.length > 20 &&
      !key.includes('isi-service-role') &&
      !key.startsWith('sb_publishable_'),
  )
}

/**
 * Builds server auth headers compatible with BOTH modern Supabase secret API keys (`sb_secret_...`)
 * and legacy JWT `service_role` keys (`eyJ...`). Never attach `Authorization: Bearer` for `sb_secret_`
 * because it is not a JWT and PostgREST/Storage reject non-JWT Bearer tokens with HTTP 401.
 */
function buildSupabaseHeaders(supabaseKey, extraHeaders = {}) {
  const headers = {
    apikey: supabaseKey,
    ...extraHeaders,
  }
  if (!String(supabaseKey || '').startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${supabaseKey}`
  }
  return headers
}

function getPromoKiddashQtyFromRow(row) {
  const explicit = Number(row?.promo_kiddash_qty ?? row?.promoKiddashQty ?? 0)
  if (explicit > 0) return explicit
  if (row?.tier_id !== NATAL_PROMO_SERVER_CONFIG.id && !Array.isArray(row?.participants)) return 0
  let count = 0
  for (const p of Array.isArray(row?.participants) ? row.participants : []) {
    if (
      (p?.categoryId === 'kiddash' || (!p?.categoryId && row?.category_id === 'kiddash')) &&
      Number(p?.unitPrice) === NATAL_PROMO_SERVER_CONFIG.kiddashPrice
    ) {
      count += 1
    }
  }
  return count
}

function mapDbRowToOrder(row) {
  if (!row) return null
  if (row.orderId && row.payment) return structuredClone(row)
  const isGiveaway = isReferralOrderRow(row)
  const referralCodeLabel = normalizeReferralCode(row.promo_code) || GIVEAWAY_SERVER_CONFIG.code
  const method = isGiveaway
    ? 'giveaway_code'
    : row.payment_method === 'mandiri_transfer'
      ? 'mandiri_transfer'
      : 'qris_statis'
  const paymentUniqueId = cleanText(row.payment_unique_id, 32).toUpperCase() || undefined
  const promoKiddashQty = getPromoKiddashQtyFromRow(row)
  return {
    orderId: row.order_id,
    bookingCode: row.booking_code,
    idempotencyKey: row.idempotency_key,
    holdSecret: row.hold_secret,
    buyerFingerprint: `${row.buyer_email}|${row.buyer_phone}`,
    buyer: row.buyer,
    createdAt: row.created_at,
    pricingTimestampUsed: row.created_at,
    categoryId: row.category_id,
    categoryName: row.category_name,
    tierId: row.tier_id,
    tierName: row.tier_name,
    unitPrice: Number(row.unit_price) || 0,
    quantity: Number(row.quantity) || 1,
    subtotal: Number(row.subtotal) || 0,
    paymentUniqueId,
    adminFee: 0,
    totalAmount: Number(row.total_amount) || 0,
    isGiveaway,
    promoCode: row.promo_code || undefined,
    promoKiddashQty,
    participants: Array.isArray(row.participants) ? row.participants : [],
    waiverAccepted: true,
    payment: {
      orderId: row.order_id,
      pgReference: row.booking_code,
      channelId: method,
      channelName: isGiveaway
        ? `Kode Referal ${referralCodeLabel} (Gratis)`
        : method === 'mandiri_transfer'
          ? 'Transfer Rekening Bank Mandiri'
          : 'QRIS Statis Resmi JTOWN',
      bankCode: method === 'mandiri_transfer' ? 'MANDIRI' : 'QRIS',
      type: method === 'mandiri_transfer' ? 'BANK_TRANSFER' : 'STATIC_QRIS',
      status: row.payment_status,
      amount: Number(row.total_amount) || 0,
      paymentUniqueId,
      adminFee: 0,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      paidAt: row.verified_at ?? undefined,
      proofUploadedAt: row.proof_uploaded_at ?? undefined,
      proofSenderName: row.proof_sender_name ?? undefined,
      proofNote: row.proof_note ?? undefined,
      hasProofImage: Boolean(row.proof_storage_path),
      proofStoragePath: row.proof_storage_path ?? undefined,
      proofMimeType: row.proof_mime_type ?? undefined,
      proofHash: row.proof_hash ?? undefined,
      rejectionReason: row.rejection_reason ?? undefined,
      promoCode: row.promo_code || undefined,
      gatewayMode: 'manual',
      statusNote:
        row.payment_status === 'PAID'
          ? isGiveaway
            ? 'Klaim kode referal telah disetujui panitia.'
            : 'Pembayaran telah diverifikasi panitia.'
          : row.payment_status === 'WAITING_VERIFICATION'
            ? isGiveaway
              ? 'Kode referal diterima — menunggu persetujuan panitia (kuota aman terkunci).'
              : 'Bukti pembayaran diterima — menunggu verifikasi panitia (kuota aman terkunci).'
            : row.payment_status === 'REJECTED'
              ? row.rejection_reason || 'Bukti pembayaran ditolak panitia.'
              : row.payment_status === 'CANCELLED'
                ? 'Kunci slot dibatalkan oleh pemesan.'
                : row.payment_status === 'EXPIRED'
                  ? 'Batas waktu 10 menit habis sebelum bukti pembayaran diunggah.'
                  : 'Kuota dikunci 10 menit — silakan selesaikan pembayaran & unggah bukti.',
    },
    eticket: row.eticket ?? undefined,
  }
}

export function sanitizeOrderForPublic(order, opts = {}) {
  if (!order) return null
  const maskPii = opts.maskPii !== false
  const redactPendingOrderId = Boolean(opts.redactPendingOrderId)
  const copy = structuredClone(order)
  delete copy.holdSecret
  delete copy.idempotencyKey
  delete copy.buyerFingerprint
  if (copy.payment) {
    delete copy.payment.proofStoragePath
    delete copy.payment.proofNote
    delete copy.payment.proofHash
    if (maskPii && copy.payment.proofSenderName) {
      copy.payment.proofSenderName = maskSenderName(copy.payment.proofSenderName)
    }
  }
  if (copy.buyer) {
    copy.buyer = {
      fullName: copy.buyer.fullName,
      email: maskPii ? maskEmail(copy.buyer.email) : copy.buyer.email,
      phone: maskPhone(copy.buyer.phone),
    }
  }
  if (copy.eticket && maskPii) {
    copy.eticket = {
      ...copy.eticket,
      recipientEmail: maskEmail(copy.eticket.recipientEmail),
      ccEmails: [],
      lastNote: copy.eticket.lastNote ? maskEmailsInText(copy.eticket.lastNote) : undefined,
    }
  }
  if (redactPendingOrderId && (copy.payment?.status === 'PENDING_PROOF' || copy.payment?.status === 'EXPIRED')) {
    copy.orderId = ''
    copy.payment.orderId = ''
  }
  if (Array.isArray(copy.participants)) {
    copy.participants = copy.participants.map((p, i) => ({
      id: p.id || `pax-${i + 1}`,
      categoryId: p.categoryId,
      categoryName: p.categoryName,
      fullName: p.fullName,
      bibName: p.bibName,
      email: '',
      phone: '',
      gender: p.gender,
      birthDate: '',
      bloodType: 'Tidak Tahu',
      jerseySize: p.jerseySize,
      emergencyName: '',
      emergencyPhone: '',
      unitPrice: p.unitPrice,
      assignedBibNumber: p.assignedBibNumber,
      ticketNumber: p.ticketNumber,
      ticketQrPayload: p.ticketQrPayload,
    }))
  }
  return copy
}

async function populateApprovedETicketsAndDispatchEmail(order, env, originHeaders) {
  const digits = order.orderId.replace(/\D/g, '').slice(-6) || '202701'
  const enrichedParticipants = order.participants.map((p, idx) => {
    const seq = String(idx + 1).padStart(2, '0')
    const ticketNumber = p.ticketNumber || `ETK-${digits}-${seq}`
    const sigSeed = `${order.bookingCode}|${order.orderId}|${ticketNumber}|${p.assignedBibNumber || ''}|${p.fullName}`
    const checksum = crypto.createHash('sha256').update(sigSeed, 'utf-8').digest('hex').slice(0, 10).toUpperCase()
    const qrPayload = `JTOWN2027|BOOK:${order.bookingCode}|ETK:${ticketNumber}|BIB:${p.assignedBibNumber || 'ISSUED'}|CHK:${checksum}`
    return {
      ...p,
      ticketNumber,
      ticketQrPayload: qrPayload,
    }
  })

  order.participants = enrichedParticipants
  const subject = `[E-Ticket Resmi] JTOWN SUPERHERO RUN 2027 — Kode Booking ${order.bookingCode} (${order.participants.length} Tiket)`
  const ccEmails = Array.from(
    new Set(
      order.participants
        .map((p) => cleanEmail(p.email))
        .filter((em) => EMAIL_REGEX.test(em) && em !== order.buyer.email),
    ),
  )

  const vercelHost = String(env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  const headersForEmail = originHeaders && (originHeaders.origin || originHeaders.host)
    ? originHeaders
    : vercelHost
      ? { host: vercelHost, origin: `https://${vercelHost}` }
      : { host: 'localhost:5173', origin: 'http://localhost:5173' }

  const emailRes = await dispatchTrustedServerETicketEmail(
    env,
    {
      to: order.buyer.email,
      cc: ccEmails,
      order: {
        bookingCode: order.bookingCode,
        orderId: order.orderId,
        buyerName: order.buyer.fullName,
        categoryName: order.categoryName,
        totalAmount: order.totalAmount,
        paidAt: order.payment.paidAt || new Date().toISOString(),
        channelName: order.payment.channelName,
        participants: order.participants,
      },
    },
    { headers: headersForEmail },
  ).catch((err) => ({
    status: 500,
    payload: { ok: false, configured: true, error: err instanceof Error ? err.message : 'Gagal kirim email' },
  }))

  order.eticket = {
    bookingCode: order.bookingCode,
    status: emailRes.payload.ok
      ? 'SENT'
      : emailRes.payload.configured === false
        ? 'NEEDS_SMTP_CONFIG'
        : 'FAILED',
    recipientEmail: order.buyer.email,
    ccEmails,
    subject,
    messageId: emailRes.payload.messageId,
    downloadUrl: emailRes.payload.downloadUrl,
    sentAt: emailRes.payload.ok ? new Date().toISOString() : undefined,
    attempts: (order.eticket?.attempts || 0) + 1,
    deliveryMode: 'smtp_relay',
    lastNote:
      emailRes.payload.message ||
      emailRes.payload.error ||
      `E-Ticket resmi telah diterbitkan untuk ${order.buyer.email}.`,
  }

  return order
}

function validateAndPrepareCheckout(input, state, paymentInfo, nowMs) {
  const pricing = resolveServerPricing(state.tiers, state.salesMode, nowMs)
  if (state.salesMode === 'coming_soon' || state.salesMode === 'closed') {
    return {
      ok: false,
      code: 'SALES_CLOSED',
      status: 403,
      error:
        state.salesMode === 'coming_soon'
          ? 'Penjualan tiket masih berstatus Coming Soon.'
          : 'Penjualan tiket saat ini sedang ditutup.',
    }
  }

  const rawPax = Array.isArray(input?.participants) ? input.participants : []
  if (rawPax.length < 1 || rawPax.length > MAX_TICKETS_PER_ORDER) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      status: 400,
      error: `Jumlah tiket per pemesanan harus 1 sampai maksimal ${MAX_TICKETS_PER_ORDER} peserta.`,
    }
  }

  const rawPromoCode = cleanText(input?.promoCode, 24)
  const promoCode = rawPromoCode ? normalizeEb1VoucherCode(rawPromoCode) : ''
  if (promoCode) {
    if (!isOfficialEb1VoucherCode(promoCode)) {
      return {
        ok: false,
        code: 'INVALID_VOUCHER',
        status: 400,
        error: 'Kode voucher tidak valid atau tidak terdaftar.',
      }
    }
    if (rawPax.length !== 1 || rawPax[0]?.categoryId === 'kiddash') {
      return {
        ok: false,
        code: 'INVALID_VOUCHER_ELIGIBILITY',
        status: 400,
        error: 'Voucher Early Bird I (Rp 135.000) hanya berlaku untuk pemesanan 1 tiket Umum 5K.',
      }
    }
  }

  const stateCategories = Array.isArray(state.categories) ? state.categories : DEFAULT_SERVER_CATEGORIES
  const enrichedActiveTier =
    (Array.isArray(state.tiers) ? state.tiers.find((t) => t.id === pricing.activeTier.id) : null) ??
    pricing.activeTier
  const requestedCatIds = new Set(rawPax.map((p) => (p?.categoryId === 'kiddash' ? 'kiddash' : 'funrun')))
  for (const catId of requestedCatIds) {
    const cat = stateCategories.find((c) => c.id === catId)
    const catStatus = resolveServerCategoryStatus(
      cat,
      state.salesMode,
      pricing.pricingPhase,
      nowMs,
      // Voucher EB1 draws from dedicated 10 slots inside global funrun quota, bypassing public wave exhaustion
      promoCode && catId === 'funrun' ? null : enrichedActiveTier,
      state?.natalPromo,
    )
    if (catStatus !== 'OPEN') {
      const catLabel = catId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K'
      return {
        ok: false,
        code: 'SALES_CLOSED',
        status: 403,
        error:
          catStatus === 'COMING_SOON'
            ? `Penjualan kategori ${catLabel} belum dibuka (Coming Soon).`
            : `Penjualan kategori ${catLabel} saat ini sudah tutup atau Sold Out.`,
      }
    }
  }

  const buyerName = cleanText(input?.buyer?.fullName || rawPax[0]?.fullName, 80)
  const buyerEmail = cleanEmail(input?.buyer?.email || rawPax[0]?.email)
  const buyerPhone = cleanPhone(input?.buyer?.phone || rawPax[0]?.phone)

  if (buyerName.length < 2) {
    return { ok: false, code: 'VALIDATION_ERROR', status: 400, error: 'Nama pemesan wajib diisi.' }
  }
  if (!EMAIL_REGEX.test(buyerEmail)) {
    return { ok: false, code: 'VALIDATION_ERROR', status: 400, error: 'Alamat email pemesan tidak valid.' }
  }
  if (buyerPhone.length < 9 || buyerPhone.length > 15) {
    return { ok: false, code: 'VALIDATION_ERROR', status: 400, error: 'Nomor WhatsApp pemesan tidak valid.' }
  }

  const tier = pricing.activeTier
  let reqFunrunQty = 0
  let reqKiddashQty = 0
  for (const rawItem of rawPax) {
    if (rawItem?.categoryId === 'kiddash') reqKiddashQty += 1
    else reqFunrunQty += 1
  }
  const inNatalWindow =
    state?.salesMode !== 'closed' &&
    state?.salesMode !== 'coming_soon' &&
    isServerNatalPromoWindow(nowMs)
  const natalFrRem = Math.max(
    0,
    Number(state?.natalPromo?.funrunRemainingSlots ?? NATAL_PROMO_SERVER_CONFIG.funrunTotalSlots),
  )
  const natalKdRem = Math.max(
    0,
    Number(state?.natalPromo?.kiddashRemainingSlots ?? NATAL_PROMO_SERVER_CONFIG.kiddashTotalSlots),
  )
  const useNatalFunrun = !promoCode && inNatalWindow && reqFunrunQty > 0 && natalFrRem >= reqFunrunQty
  const useNatalKiddash = !promoCode && inNatalWindow && reqKiddashQty > 0 && natalKdRem >= reqKiddashQty

  let funrunQty = 0
  let kiddashQty = 0
  let subtotal = 0

  const participants = []

  for (let i = 0; i < rawPax.length; i++) {
    const p = rawPax[i] || {}
    const catId = p.categoryId === 'kiddash' ? 'kiddash' : 'funrun'
    const fullName = cleanText(p.fullName, 80)
    if (fullName.length < 2) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        status: 400,
        error: `Nama lengkap peserta #${i + 1} wajib diisi.`,
      }
    }
    const birthDate = normalizeBirthDate(p.birthDate)
    if (!birthDate) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        status: 400,
        error: `Tanggal lahir peserta #${i + 1} wajib diisi dengan format YYYY-MM-DD yang valid.`,
      }
    }

    const pEmail = cleanEmail(p.email)
    const pPhone = cleanPhone(p.phone)
    if (typeof p.email === 'string' && p.email.trim() && !EMAIL_REGEX.test(pEmail)) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        status: 400,
        error: `Format email peserta #${i + 1} tidak valid.`,
      }
    }
    if (typeof p.phone === 'string' && p.phone.trim() && (pPhone.length < 9 || pPhone.length > 15)) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        status: 400,
        error: `Nomor telepon peserta #${i + 1} tidak valid.`,
      }
    }

    const applyNatalUnit =
      (catId === 'funrun' && useNatalFunrun) || (catId === 'kiddash' && useNatalKiddash)
    const natalUnitPrice =
      catId === 'kiddash'
        ? NATAL_PROMO_SERVER_CONFIG.kiddashPrice
        : NATAL_PROMO_SERVER_CONFIG.funrunPrice
    const unitPrice = promoCode
      ? EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price
      : applyNatalUnit
        ? natalUnitPrice
        : Number(tier.prices?.[catId]) || (catId === 'kiddash' ? 175000 : 225000)
    if (catId === 'kiddash') kiddashQty += 1
    else funrunQty += 1
    subtotal += unitPrice

    participants.push({
      id: cleanText(p.id, 40) || `pax-${i + 1}`,
      categoryId: catId,
      categoryName: catId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K',
      fullName,
      bibName: cleanBibName(p.bibName, fullName),
      email: EMAIL_REGEX.test(pEmail) ? pEmail : '',
      phone: pPhone.length >= 9 ? pPhone : '',
      gender: p.gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki',
      birthDate,
      bloodType: cleanText(p.bloodType, 16) || 'Tidak Tahu',
      jerseySize: normalizeJerseySize(p.jerseySize, catId),
      emergencyName: cleanText(p.emergencyName || buyerName, 80),
      emergencyPhone: cleanPhone(p.emergencyPhone || buyerPhone),
      unitPrice,
    })
  }

  const effectiveOrderTier = promoCode
    ? (Array.isArray(state.tiers) ? state.tiers.find((t) => t.id === 'war-ticket') : null) ?? {
        id: 'war-ticket',
        name: 'Early Bird I',
      }
    : useNatalFunrun || (funrunQty === 0 && useNatalKiddash)
      ? {
          id: NATAL_PROMO_SERVER_CONFIG.id,
          name: NATAL_PROMO_SERVER_CONFIG.label,
        }
      : tier

  const promoKiddashQty = useNatalKiddash ? kiddashQty : 0

  const expectedTierId = cleanText(input?.expectedTierId, 40)
  const hasExpectedAmount =
    input?.expectedTotalAmount !== undefined &&
    input?.expectedTotalAmount !== null &&
    Number.isFinite(Number(input.expectedTotalAmount))
  const expectedTierMatches =
    !expectedTierId ||
    expectedTierId === effectiveOrderTier.id ||
    (Boolean(promoCode) && expectedTierId === 'war-ticket')
  if (
    !expectedTierMatches ||
    (hasExpectedAmount && Math.round(Number(input.expectedTotalAmount)) !== subtotal)
  ) {
    return {
      ok: false,
      code: 'WAVE_PRICE_CHANGED',
      status: 409,
      error: `Gelombang harga atau kuota promo baru saja berubah ke ${effectiveOrderTier.name} (total diperbarui menjadi ${formatIdrSimple(subtotal)}). Periksa ringkasan harga lalu klik Lanjut Pembayaran sekali lagi.`,
    }
  }

  const idempotencyKey =
    cleanText(input?.idempotencyKey, 80) || `IDEMP-${nowMs.toString(36).toUpperCase()}-${randomCode(6)}`
  const seqSuffix = String(Math.floor(1000 + Math.random() * 9000))
  const orderId = `JTR-2027-${seqSuffix}-${randomCode(4)}`
  const bookingCode = `JTR-${randomCode(6)}`
  const holdSecret = crypto.randomBytes(24).toString('hex')
  const expiresAt = new Date(nowMs + paymentInfo.holdMinutes * 60 * 1000).toISOString()
  const paymentMethod = 'qris_statis'

  const catSummaryParts = []
  if (funrunQty > 0) catSummaryParts.push(`${funrunQty}x Umum 5K`)
  if (kiddashQty > 0) catSummaryParts.push(`${kiddashQty}x Kids Dash 1K`)

  return {
    ok: true,
    prepared: {
      orderId,
      bookingCode,
      idempotencyKey,
      holdSecret,
      buyerName: normalizePersonName(buyerName),
      buyerEmail,
      buyerPhone,
      buyer: { fullName: buyerName, email: buyerEmail, phone: buyerPhone },
      participants,
      categoryId: funrunQty >= kiddashQty ? 'funrun' : 'kiddash',
      categoryName: catSummaryParts.join(' + '),
      tierId: effectiveOrderTier.id,
      tierName: effectiveOrderTier.name,
      unitPrice: participants[0].unitPrice,
      quantity: participants.length,
      subtotal,
      totalAmount: subtotal, // Exact nominal: 0 adminFee, 0 unique code!
      promoCode: promoCode || undefined,
      funrunQty,
      kiddashQty,
      promoKiddashQty,
      paymentMethod,
      expiresAt,
      eticket: {
        bookingCode,
        status: 'PENDING_PAYMENT',
        recipientEmail: buyerEmail,
        ccEmails: [],
        subject: `[E-Ticket Resmi] JTOWN SUPERHERO RUN 2027 — Kode Booking ${bookingCode}`,
        attempts: 0,
        deliveryMode: 'smtp_relay',
        lastNote: 'E-Ticket akan otomatis dikirim ke email setelah bukti pembayaran disetujui panitia.',
      },
    },
  }
}

function allocatePaymentUniqueId(orders) {
  const existing = new Set(orders.map((o) => String(o.payment_unique_id || '').toUpperCase()).filter(Boolean))
  for (let i = 0; i < 64; i++) {
    const candidate = `PAY-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
    if (!existing.has(candidate)) return candidate
  }
  return `PAY-${crypto.randomBytes(6).toString('hex').toUpperCase()}`
}

function buildContentionError(status, catId, earliestExpiryAt) {
  const catLabel = catId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K'
  if (status === 'SOLD_OUT') {
    return {
      ok: false,
      code: 'SOLD_OUT',
      status: 409,
      error: `Mohon maaf, kuota tiket ${catLabel} pada gelombang ini sudah Sold Out.`,
    }
  }
  return {
    ok: false,
    code: 'HELD_BY_OTHERS',
    status: 409,
    earliestExpiryAt: earliestExpiryAt ? String(earliestExpiryAt) : undefined,
    error: `Sisa kuota terakhir ${catLabel} baru saja dikunci pembeli lain yang sedang menyelesaikan pembayaran. Data form Anda tetap tersimpan — otomatis terbuka kembali jika tidak dibayar dalam 10 menit.`,
  }
}

/**
 * Creates a TicketStore instance backed by Supabase PostgreSQL + Storage when configured,
 * or a deterministic Promise-mutex serialized in-memory store for local dev & tests.
 */
export function createTicketStore(env = {}) {
  const useSupabase = isSupabaseConfigured(env)
  const supabaseUrl = String(env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  const supabaseKey = String(env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  const paymentInfo = getPaymentInfoFromEnv(env)

  const PUBLIC_STATE_CACHE_TTL_MS = 1500
  let cachedSupabasePublicState = null
  const invalidatePublicStateCache = () => {
    cachedSupabasePublicState = null
  }

  // --- IN-MEMORY MUTEX FALLBACK STATE ---
  const mem = {
    salesMode: 'auto',
    tiers: structuredClone(DEFAULT_SERVER_TIERS),
    categories: structuredClone(DEFAULT_SERVER_CATEGORIES),
    orders: [], // raw db-shaped rows
    proofs: new Map(), // path -> { mimeType, data: Buffer }
    waitlist: [],
  }

  let mutexChain = Promise.resolve()
  const withMutex = (fn) => {
    const run = mutexChain.then(fn, fn)
    mutexChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async function sbRpc(fnName, params = {}) {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: buildSupabaseHeaders(supabaseKey, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(params),
    })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error(`Supabase RPC ${fnName} gagal (${res.status}): ${txt}`)
    }
    return res.json()
  }

  async function sbRest(pathAndQuery, options = {}) {
    const res = await fetch(`${supabaseUrl}/rest/v1/${pathAndQuery}`, {
      ...options,
      headers: buildSupabaseHeaders(supabaseKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(options.headers || {}),
      }),
    })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error(`Supabase REST gagal (${res.status}): ${txt}`)
    }
    const text = await res.text()
    return text ? JSON.parse(text) : null
  }

  function memSweepExpired(nowMs) {
    for (const row of mem.orders) {
      if (row.payment_status === 'PENDING_PROOF' && Date.parse(row.expires_at) <= nowMs) {
        row.payment_status = 'EXPIRED'
        row.updated_at = new Date(nowMs).toISOString()
      }
    }
  }

  function memComputeCategories(nowMs) {
    return mem.categories.map((cat) => {
      let confirmedCount = 0
      let reservedCount = 0
      for (const row of mem.orders) {
        const qty = cat.id === 'funrun' ? row.funrun_qty : row.kiddash_qty
        if (qty <= 0) continue
        if (row.payment_status === 'WAITING_VERIFICATION' || row.payment_status === 'PAID') {
          confirmedCount += qty
        } else if (row.payment_status === 'PENDING_PROOF' && Date.parse(row.expires_at) > nowMs) {
          reservedCount += qty
        }
      }
      return {
        id: cat.id,
        name: cat.name,
        quota: cat.quota,
        salesMode: cat.salesMode ?? 'auto',
        openAt: cat.openAt ?? '',
        closeAt: cat.closeAt ?? '',
        confirmedCount,
        reservedCount,
        availableCount: Math.max(0, cat.quota - confirmedCount - reservedCount),
      }
    })
  }

  function buildNatalPromoStatsObject(frConfirmed, frReserved, kdConfirmed, kdReserved) {
    const funrunUsedSlots = frConfirmed + frReserved
    const kiddashUsedSlots = kdConfirmed + kdReserved
    return {
      id: NATAL_PROMO_SERVER_CONFIG.id,
      label: NATAL_PROMO_SERVER_CONFIG.label,
      price: NATAL_PROMO_SERVER_CONFIG.price,
      funrunPrice: NATAL_PROMO_SERVER_CONFIG.funrunPrice,
      kiddashPrice: NATAL_PROMO_SERVER_CONFIG.kiddashPrice,
      startAt: NATAL_PROMO_SERVER_CONFIG.startAt,
      endAt: NATAL_PROMO_SERVER_CONFIG.endAt,
      funrunTotalSlots: NATAL_PROMO_SERVER_CONFIG.funrunTotalSlots,
      funrunConfirmedSlots: frConfirmed,
      funrunReservedSlots: frReserved,
      funrunUsedSlots,
      funrunRemainingSlots: Math.max(0, NATAL_PROMO_SERVER_CONFIG.funrunTotalSlots - funrunUsedSlots),
      kiddashTotalSlots: NATAL_PROMO_SERVER_CONFIG.kiddashTotalSlots,
      kiddashConfirmedSlots: kdConfirmed,
      kiddashReservedSlots: kdReserved,
      kiddashUsedSlots,
      kiddashRemainingSlots: Math.max(0, NATAL_PROMO_SERVER_CONFIG.kiddashTotalSlots - kiddashUsedSlots),
    }
  }

  function memBuildWaveAndGiveawayStats(tiersInput, nowMs) {
    const waveMap = new Map()
    for (const t of tiersInput) {
      waveMap.set(t.id, { confirmedCount: 0, reservedCount: 0 })
    }
    let giveawayUsedSlots = 0
    let voucherUsedSlots = 0
    let natalFrConfirmed = 0
    let natalFrReserved = 0
    let natalKdConfirmed = 0
    let natalKdReserved = 0
    for (const row of mem.orders) {
      const isGiveaway = isReferralOrderRow(row)
      const isVoucher = isEb1VoucherOrderRow(row)
      const isConfirmed = row.payment_status === 'WAITING_VERIFICATION' || row.payment_status === 'PAID'
      const isActiveHold = row.payment_status === 'PENDING_PROOF' && Date.parse(row.expires_at) > nowMs
      if (isGiveaway) {
        if (isConfirmed) giveawayUsedSlots += Math.max(1, Number(row.funrun_qty) || 1)
        continue
      }
      if (isVoucher) {
        if (isConfirmed || isActiveHold) voucherUsedSlots += 1
        if (Number(row.funrun_qty) > 0 && waveMap.has('war-ticket')) {
          const eb1Entry = waveMap.get('war-ticket')
          if (isConfirmed) eb1Entry.confirmedCount += Number(row.funrun_qty)
          else if (isActiveHold) eb1Entry.reservedCount += Number(row.funrun_qty)
        }
        continue
      }
      const promoKdQty = getPromoKiddashQtyFromRow(row)
      if (promoKdQty > 0) {
        if (isConfirmed) natalKdConfirmed += promoKdQty
        else if (isActiveHold) natalKdReserved += promoKdQty
      }
      if (row.tier_id === NATAL_PROMO_SERVER_CONFIG.id && Number(row.funrun_qty) > 0) {
        if (isConfirmed) natalFrConfirmed += Number(row.funrun_qty)
        else if (isActiveHold) natalFrReserved += Number(row.funrun_qty)
        continue
      }
      if (Number(row.funrun_qty) > 0 && waveMap.has(row.tier_id)) {
        const entry = waveMap.get(row.tier_id)
        if (isConfirmed) entry.confirmedCount += Number(row.funrun_qty)
        else if (isActiveHold) entry.reservedCount += Number(row.funrun_qty)
      }
    }

    const enrichedTiers = tiersInput.map((t) => {
      const cap = Math.max(0, Number(t.waveQuota) || 0)
      const st = waveMap.get(t.id) ?? { confirmedCount: 0, reservedCount: 0 }
      return {
        ...structuredClone(t),
        waveQuota: cap,
        waveConfirmedCount: st.confirmedCount,
        waveReservedCount: st.reservedCount,
        waveAvailableCount: cap > 0 ? Math.max(0, cap - st.confirmedCount - st.reservedCount) : undefined,
      }
    })

    const giveaway = {
      codeLabel: GIVEAWAY_SERVER_CONFIG.code,
      promoPeriodLabel: GIVEAWAY_SERVER_CONFIG.promoPeriodLabel,
      announcementLabel: GIVEAWAY_SERVER_CONFIG.announcementLabel,
      totalSlots: GIVEAWAY_SERVER_CONFIG.totalSlots,
      usedSlots: giveawayUsedSlots,
      remainingSlots: Math.max(0, GIVEAWAY_SERVER_CONFIG.totalSlots - giveawayUsedSlots),
      activeFrom: GIVEAWAY_SERVER_CONFIG.activeFrom,
      activeUntil: GIVEAWAY_SERVER_CONFIG.activeUntil,
    }

    const voucherProgram = {
      label: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.label,
      price: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price,
      totalSlots: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.totalSlots,
      usedSlots: voucherUsedSlots,
      remainingSlots: Math.max(0, EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.totalSlots - voucherUsedSlots),
    }

    const natalPromo = buildNatalPromoStatsObject(
      natalFrConfirmed,
      natalFrReserved,
      natalKdConfirmed,
      natalKdReserved,
    )

    return { tiers: enrichedTiers, giveaway, voucherProgram, natalPromo }
  }

  function mergeSbWaveAndGiveaway(tiersInput, raw) {
    const sbStats = raw?.waveStats || {}
    const tiers = tiersInput.map((t) => {
      const cap = Math.max(0, Number(t.waveQuota) || 0)
      const st = sbStats[t.id] || {}
      const confirmed = Math.max(0, Number(st.confirmedCount) || 0)
      const reserved = Math.max(0, Number(st.reservedCount) || 0)
      return {
        ...t,
        waveQuota: cap,
        waveConfirmedCount: confirmed,
        waveReservedCount: reserved,
        waveAvailableCount: cap > 0 ? Math.max(0, cap - confirmed - reserved) : undefined,
      }
    })
    const usedSlots = Math.max(0, Number(raw?.giveaway?.usedSlots) || 0)
    const giveaway = {
      codeLabel: GIVEAWAY_SERVER_CONFIG.code,
      promoPeriodLabel: GIVEAWAY_SERVER_CONFIG.promoPeriodLabel,
      announcementLabel: GIVEAWAY_SERVER_CONFIG.announcementLabel,
      totalSlots: GIVEAWAY_SERVER_CONFIG.totalSlots,
      usedSlots,
      remainingSlots: Math.max(0, GIVEAWAY_SERVER_CONFIG.totalSlots - usedSlots),
      activeFrom: GIVEAWAY_SERVER_CONFIG.activeFrom,
      activeUntil: GIVEAWAY_SERVER_CONFIG.activeUntil,
    }
    const vUsed = Math.max(0, Number(raw?.voucherProgram?.usedSlots) || 0)
    const voucherProgram = {
      label: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.label,
      price: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price,
      totalSlots: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.totalSlots,
      usedSlots: vUsed,
      remainingSlots: Math.max(0, EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.totalSlots - vUsed),
    }
    const rawNatal = raw?.natalPromo || {}
    const natalPromo = buildNatalPromoStatsObject(
      Math.max(0, Number(rawNatal.funrunConfirmedSlots) || 0),
      Math.max(0, Number(rawNatal.funrunReservedSlots) || 0),
      Math.max(0, Number(rawNatal.kiddashConfirmedSlots) || 0),
      Math.max(0, Number(rawNatal.kiddashReservedSlots) || 0),
    )
    return { tiers, giveaway, voucherProgram, natalPromo }
  }

  return {
    async getPublicState(nowMs = Date.now(), opts = {}) {
      if (useSupabase) {
        const realNow = Date.now()
        if (
          !opts?.bypassCache &&
          cachedSupabasePublicState &&
          realNow < cachedSupabasePublicState.expiresAtRealMs &&
          Math.abs(nowMs - cachedSupabasePublicState.nowMs) < 5000
        ) {
          return cachedSupabasePublicState.data
        }
        const raw = await sbRpc('get_public_ticket_state', { p_now: new Date(nowMs).toISOString() })
        const baseTiers =
          normalizeOfficialTiers(raw?.tiers) ?? structuredClone(DEFAULT_SERVER_TIERS)
        const { tiers, giveaway, voucherProgram, natalPromo } = mergeSbWaveAndGiveaway(baseTiers, raw)
        const result = {
          storageMode: 'supabase',
          salesMode: raw?.salesMode || 'auto',
          tiers,
          categories: raw?.categories || [],
          giveaway,
          voucherProgram,
          natalPromo,
          paymentInfo,
        }
        cachedSupabasePublicState = {
          data: result,
          nowMs,
          expiresAtRealMs: Date.now() + PUBLIC_STATE_CACHE_TTL_MS,
        }
        return result
      }

      return withMutex(() => {
        memSweepExpired(nowMs)
        const { tiers, giveaway, voucherProgram, natalPromo } = memBuildWaveAndGiveawayStats(mem.tiers, nowMs)
        return {
          storageMode: 'memory',
          salesMode: mem.salesMode,
          tiers,
          categories: memComputeCategories(nowMs),
          giveaway,
          voucherProgram,
          natalPromo,
          paymentInfo,
        }
      })
    },

    async checkEb1VoucherCode(rawCode, nowMs = Date.now()) {
      const code = normalizeEb1VoucherCode(rawCode)
      if (!isOfficialEb1VoucherCode(code)) {
        return { ok: false, status: 400, code: 'INVALID_VOUCHER', error: 'Kode voucher tidak valid atau tidak terdaftar.' }
      }
      const state = await this.getPublicState(nowMs, { bypassCache: true })
      const pricing = resolveServerPricing(state.tiers, state.salesMode, nowMs)
      const frCat = state.categories?.find((c) => c.id === 'funrun')
      const frStatus = resolveServerCategoryStatus(frCat, state.salesMode, pricing.pricingPhase, nowMs, null)
      if (frStatus !== 'OPEN') {
        return {
          ok: false,
          status: 403,
          code: 'SALES_CLOSED',
          error:
            frStatus === 'COMING_SOON'
              ? 'Penjualan kategori Umum 5K belum dibuka.'
              : 'Penjualan kategori Umum 5K sudah tutup atau kuota penuh.',
        }
      }
      if ((frCat?.availableCount ?? 0) < 1) {
        return { ok: false, status: 409, code: 'SOLD_OUT', error: 'Kuota tiket Umum 5K sudah habis.' }
      }

      if (useSupabase) {
        const rows = await sbRest(
          `orders?promo_code=ilike.${encodeURIComponent(code)}&select=order_id,payment_status,expires_at`,
          { method: 'GET' },
        )
        const conflict = (rows || []).find(
          (r) =>
            r.payment_status === 'PAID' ||
            r.payment_status === 'WAITING_VERIFICATION' ||
            (r.payment_status === 'PENDING_PROOF' && Date.parse(r.expires_at) > nowMs),
        )
        if (conflict) {
          return {
            ok: false,
            status: 409,
            code: 'VOUCHER_ALREADY_USED',
            error: `Kode voucher ${code} sudah digunakan atau sedang dipakai pesanan lain.`,
          }
        }
        return {
          ok: true,
          promoCode: code,
          price: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price,
          label: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.label,
        }
      }

      return withMutex(() => {
        memSweepExpired(nowMs)
        const conflict = mem.orders.find(
          (o) =>
            normalizeEb1VoucherCode(o.promo_code) === code &&
            (o.payment_status === 'PAID' ||
              o.payment_status === 'WAITING_VERIFICATION' ||
              (o.payment_status === 'PENDING_PROOF' && Date.parse(o.expires_at) > nowMs)),
        )
        if (conflict) {
          return {
            ok: false,
            status: 409,
            code: 'VOUCHER_ALREADY_USED',
            error: `Kode voucher ${code} sudah digunakan atau sedang dipakai pesanan lain.`,
          }
        }
        return {
          ok: true,
          promoCode: code,
          price: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price,
          label: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.label,
        }
      })
    },

    async lookupPublicOrders(query, nowMs = Date.now()) {
      const q = cleanText(query, 120).toLowerCase()
      const qDigits = cleanPhone(query)
      if (q.length < 4) return []

      const toPublicRow = (r) => {
        const isExactCode =
          r.booking_code?.toLowerCase() === q || r.order_id?.toLowerCase() === q
        return sanitizeOrderForPublic(mapDbRowToOrder(r), {
          maskPii: true,
          redactPendingOrderId: !isExactCode,
        })
      }

      if (useSupabase) {
        const rows = await sbRpc('lookup_public_orders', {
          p_query: q,
          p_phone: qDigits,
          p_now: new Date(nowMs).toISOString(),
        })
        return (Array.isArray(rows) ? rows : []).slice(0, 10).map(toPublicRow)
      }

      return withMutex(() => {
        memSweepExpired(nowMs)
        return mem.orders
          .filter(
            (r) =>
              r.booking_code.toLowerCase() === q ||
              r.order_id.toLowerCase() === q ||
              r.buyer_email === q ||
              (qDigits.length >= 9 && r.buyer_phone === qDigits),
          )
          .slice(0, 10)
          .map(toPublicRow)
      })
    },

    async reserveOrder(input, nowMs = Date.now()) {
      if (useSupabase) {
        const state = await this.getPublicState(nowMs, { bypassCache: true })
        const check = validateAndPrepareCheckout(input, state, paymentInfo, nowMs)
        if (!check.ok) return check
        const res = await sbRpc('reserve_ticket_order', {
          p_payload: check.prepared,
          p_now: new Date(nowMs).toISOString(),
        })
        invalidatePublicStateCache()
        if (res.status === 'RESERVED') {
          const mapped = mapDbRowToOrder(res.order)
          return {
            ok: true,
            order: sanitizeOrderForPublic(mapped, { maskPii: false }),
            holdSecret: check.prepared.holdSecret,
          }
        }
        if (res.status === 'EXISTING_IDEMPOTENT') {
          const mapped = mapDbRowToOrder(res.order)
          return {
            ok: true,
            resumed: true,
            order: sanitizeOrderForPublic(mapped, { maskPii: false }),
            holdSecret: res.order.hold_secret,
          }
        }
        if (res.status === 'BUYER_HAS_UNVERIFIED_ORDER' || res.status === 'DUPLICATE_BIODATA') {
          const conflictStatus =
            res.paymentStatus || (res.status === 'DUPLICATE_BIODATA' ? 'PAID' : 'WAITING_VERIFICATION')
          return buildDuplicateBiodataError(
            conflictStatus,
            res.matchTarget || res.matchType || 'buyer_contact',
            res.matchedName || '',
          )
        }
        if (res.status === 'VOUCHER_ALREADY_USED') {
          return { ok: false, status: 409, code: 'VOUCHER_ALREADY_USED', error: res.error || 'Kode voucher sudah digunakan atau sedang dipakai pesanan lain.' }
        }
        if (res.status === 'INVALID_VOUCHER' || res.status === 'INVALID_VOUCHER_ELIGIBILITY') {
          return { ok: false, status: 400, code: res.status, error: res.error || 'Kode voucher tidak valid.' }
        }
        if (res.status === 'PROMO_QUOTA_EXHAUSTED') {
          return {
            ok: false,
            status: 409,
            code: 'WAVE_PRICE_CHANGED',
            error: 'Kuota Promo Natal & Tahun Baru (50 tiket) baru saja habis terambil pendaftar lain. Tarif otomatis kembali ke gelombang yang sedang berjalan.',
          }
        }
        if (res.status === 'SOLD_OUT' || res.status === 'HELD_BY_OTHERS') {
          return buildContentionError(res.status, res.categoryId, res.earliestExpiryAt)
        }
        return { ok: false, code: 'VALIDATION_ERROR', status: 400, error: res.error || 'Gagal mengunci kuota.' }
      }

      // SERIALIZED MUTEX EXECUTION (guarantees 0 double-checkout across concurrent promises!)
      return withMutex(() => {
        memSweepExpired(nowMs)
        const { tiers: enrichedTiers, natalPromo } = memBuildWaveAndGiveawayStats(mem.tiers, nowMs)
        const check = validateAndPrepareCheckout(
          input,
          { tiers: enrichedTiers, salesMode: mem.salesMode, categories: mem.categories, natalPromo },
          paymentInfo,
          nowMs,
        )
        if (!check.ok) return check
        const p = check.prepared

        // 1. Idempotency check (only matches active holds, waiting verification, or paid orders)
        const byIdemp = mem.orders.find(
          (o) =>
            o.idempotency_key === p.idempotencyKey &&
            (o.payment_status === 'WAITING_VERIFICATION' ||
              o.payment_status === 'PAID' ||
              (o.payment_status === 'PENDING_PROOF' && Date.parse(o.expires_at) > nowMs)),
        )
        if (byIdemp) {
          return {
            ok: true,
            resumed: true,
            order: sanitizeOrderForPublic(mapDbRowToOrder(byIdemp), { maskPii: false }),
            holdSecret: byIdemp.hold_secret,
          }
        }

        // 1b. Single-use EB1 voucher collision check under mutex
        if (p.promoCode) {
          const voucherUsedByOther = mem.orders.find(
            (o) =>
              normalizeEb1VoucherCode(o.promo_code) === p.promoCode &&
              (o.payment_status === 'PAID' ||
                o.payment_status === 'WAITING_VERIFICATION' ||
                (o.payment_status === 'PENDING_PROOF' && Date.parse(o.expires_at) > nowMs)),
          )
          if (voucherUsedByOther) {
            return {
              ok: false,
              status: 409,
              code: 'VOUCHER_ALREADY_USED',
              error: `Kode voucher ${p.promoCode} sudah digunakan atau sedang dipakai pesanan lain.`,
            }
          }
        }

        // 2. Per-buyer and per-participant biodata guard across active/paid orders (never leak rival orders!)
        const biodataConflict = findBiodataConflict(mem.orders, p, nowMs)
        if (biodataConflict) {
          return buildDuplicateBiodataError(
            biodataConflict.paymentStatus,
            biodataConflict.matchTarget,
            biodataConflict.matchedName,
          )
        }

        // 3. Atomic all-or-nothing quota check across BOTH categories AND Umum 5K active wave cap
        const catStats = memComputeCategories(nowMs)
        for (const [catId, needed] of [
          ['funrun', p.funrunQty],
          ['kiddash', p.kiddashQty],
        ]) {
          if (needed <= 0) continue
          const st = catStats.find((c) => c.id === catId)
          if (!st || needed > st.availableCount) {
            const confirmedOnlyFull = !st || st.confirmedCount + needed > st.quota
            const earliest = mem.orders
              .filter(
                (o) =>
                  o.payment_status === 'PENDING_PROOF' &&
                  Date.parse(o.expires_at) > nowMs &&
                  (catId === 'funrun' ? o.funrun_qty > 0 : o.kiddash_qty > 0),
              )
              .map((o) => o.expires_at)
              .sort()[0]
            return buildContentionError(
              confirmedOnlyFull ? 'SOLD_OUT' : 'HELD_BY_OTHERS',
              catId,
              earliest,
            )
          }
        }

        if (p.tierId === NATAL_PROMO_SERVER_CONFIG.id && p.funrunQty > 0) {
          if (p.funrunQty > natalPromo.funrunRemainingSlots) {
            return {
              ok: false,
              status: 409,
              code: 'WAVE_PRICE_CHANGED',
              error: 'Kuota Promo Natal & Tahun Baru Umum 5K (50 tiket) baru saja habis terambil pendaftar lain. Tarif otomatis kembali ke gelombang yang sedang berjalan.',
            }
          }
        }
        if (p.promoKiddashQty > 0) {
          if (p.promoKiddashQty > natalPromo.kiddashRemainingSlots) {
            return {
              ok: false,
              status: 409,
              code: 'WAVE_PRICE_CHANGED',
              error: 'Kuota Promo Natal & Tahun Baru Kids Dash 1K (50 tiket) baru saja habis terambil pendaftar lain. Tarif otomatis kembali ke tarif normal Rp 175.000.',
            }
          }
        }

        const activeWave = enrichedTiers.find((t) => t.id === p.tierId)
        const waveCap = Number(activeWave?.waveQuota) || 0
        if (p.funrunQty > 0 && waveCap > 0 && !p.promoCode && p.tierId !== NATAL_PROMO_SERVER_CONFIG.id) {
          const waveAvail = Number(activeWave.waveAvailableCount ?? 0)
          if (p.funrunQty > waveAvail) {
            const confirmedFull = Number(activeWave.waveConfirmedCount ?? 0) + p.funrunQty > waveCap
            const earliestWave = mem.orders
              .filter(
                (o) =>
                  !isSpecialPromoOrderRow(o) &&
                  o.tier_id === p.tierId &&
                  o.funrun_qty > 0 &&
                  o.payment_status === 'PENDING_PROOF' &&
                  Date.parse(o.expires_at) > nowMs,
              )
              .map((o) => o.expires_at)
              .sort()[0]
            return buildContentionError(confirmedFull ? 'SOLD_OUT' : 'HELD_BY_OTHERS', 'funrun', earliestWave)
          }
        }

        // 4. Generate non-monetary backend Payment Unique ID & commit locked PENDING_PROOF row (exact ticket price)
        const nowIso = new Date(nowMs).toISOString()
        const paymentUniqueId = allocatePaymentUniqueId(mem.orders)
        const newRow = {
          order_id: p.orderId,
          booking_code: p.bookingCode,
          idempotency_key: p.idempotencyKey,
          hold_secret: p.holdSecret,
          buyer_name: p.buyerName,
          buyer_email: p.buyerEmail,
          buyer_phone: p.buyerPhone,
          buyer: p.buyer,
          participants: p.participants,
          category_id: p.categoryId,
          category_name: p.categoryName,
          tier_id: p.tierId,
          tier_name: p.tierName,
          unit_price: p.unitPrice,
          quantity: p.quantity,
          subtotal: p.subtotal,
          unique_code: 0,
          payment_unique_id: paymentUniqueId,
          total_amount: p.subtotal,
          is_giveaway: false,
          promo_code: p.promoCode || null,
          funrun_qty: p.funrunQty,
          kiddash_qty: p.kiddashQty,
          promo_kiddash_qty: p.promoKiddashQty || 0,
          payment_method: p.paymentMethod,
          payment_status: 'PENDING_PROOF',
          expires_at: p.expiresAt,
          proof_storage_path: null,
          proof_mime_type: null,
          proof_hash: null,
          proof_sender_name: null,
          proof_note: null,
          proof_uploaded_at: null,
          rejection_reason: null,
          verified_at: null,
          eticket: p.eticket,
          created_at: nowIso,
          updated_at: nowIso,
        }
        mem.orders.unshift(newRow)
        return {
          ok: true,
          order: sanitizeOrderForPublic(mapDbRowToOrder(newRow), { maskPii: false }),
          holdSecret: p.holdSecret,
        }
      })
    },

    async submitPaymentProof(input, nowMs = Date.now()) {
      const orderId = cleanText(input?.orderId, 40)
      const bookingCode = cleanText(input?.bookingCode, 20).toUpperCase()
      const method = 'qris_statis'
      const senderName = cleanText(input?.senderName, 80)
      const note = cleanText(input?.note, 160)
      const expectedPaymentUniqueId = cleanText(input?.paymentUniqueId, 32).toUpperCase() || null

      if (!STRICT_ORDER_ID_REGEX.test(orderId) || bookingCode.length < 4) {
        return { ok: false, status: 400, error: 'Format Order ID atau Kode Booking tidak valid.' }
      }

      const prep = prepareProofImagePayload({
        orderId,
        paymentUniqueId: expectedPaymentUniqueId,
        imageBuffer: input?.imageBuffer,
        nowMs,
      })
      if (!prep.ok) return prep
      const { buf, mimeType, proofHash, enforceUniqueProof, safeOrderSegment, ext, storageNonce, storagePath } = prep

      if (useSupabase) {
        // Pre-validate order exists and is eligible BEFORE writing to Storage (prevents orphan spam)
        const existingRows = await sbRest(
          `orders?order_id=eq.${encodeURIComponent(orderId)}&booking_code=eq.${encodeURIComponent(bookingCode)}&select=order_id,payment_status,payment_unique_id,total_amount,expires_at,tier_id,funrun_qty,kiddash_qty,is_giveaway,promo_code`,
          { method: 'GET' },
        )
        const existing = existingRows?.[0]
        if (!existing) {
          return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        }
        if (
          expectedPaymentUniqueId &&
          existing.payment_unique_id &&
          String(existing.payment_unique_id).toUpperCase() !== expectedPaymentUniqueId
        ) {
          return {
            ok: false,
            status: 409,
            code: 'PAYMENT_ID_MISMATCH',
            error: `ID Pembayaran unik tidak cocok dengan sesi pesanan aktif (${existing.payment_unique_id}). Muat ulang halaman sebelum mengunggah bukti.`,
          }
        }
        if (existing.payment_status === 'WAITING_VERIFICATION') {
          return { ok: false, status: 409, error: 'Bukti pembayaran untuk pesanan ini sudah diterima (maksimal 1x pengiriman) dan sedang diverifikasi panitia.' }
        }
        if (existing.payment_status === 'REJECTED' || existing.payment_status === 'CANCELLED') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah tidak aktif (ditolak atau dibatalkan).' }
        }
        if (existing.payment_status === 'PAID') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah disetujui dan lunas.' }
        }
        const existingExpired =
          existing.payment_status === 'EXPIRED' ||
          (existing.payment_status === 'PENDING_PROOF' && Date.parse(existing.expires_at) <= nowMs)
        if (existingExpired) {
          const currentState = await this.getPublicState(nowMs, { bypassCache: true })
          if (isExpiredHoldBlockedBySchedule(existing, currentState, nowMs)) {
            return {
              ok: false,
              status: 409,
              code: 'SALES_CLOSED',
              error: 'Batas waktu 10 menit dan periode gelombang pesanan ini telah berakhir. Silakan buat pesanan baru pada gelombang aktif.',
            }
          }
        }

        const resolvedStoragePath = existing.payment_unique_id
          ? `${safeOrderSegment}-${String(existing.payment_unique_id).replace(/[^A-Za-z0-9_-]/g, '')}-${nowMs}-${storageNonce}.${ext}`
          : storagePath

        const upRes = await fetch(`${supabaseUrl}/storage/v1/object/payment-proofs/${resolvedStoragePath}`, {
          method: 'POST',
          headers: buildSupabaseHeaders(supabaseKey, {
            'Content-Type': mimeType,
            'x-upsert': 'false',
          }),
          body: buf,
        })
        if (!upRes.ok) {
          return { ok: false, status: 500, error: 'Gagal menyimpan gambar bukti pembayaran ke server.' }
        }

        const rpcRes = await sbRpc('submit_order_proof', {
          p_order_id: orderId,
          p_booking_code: bookingCode,
          p_payment_method: method,
          p_storage_path: resolvedStoragePath,
          p_mime_type: mimeType,
          p_sender_name: senderName,
          p_note: note,
          p_now: new Date(nowMs).toISOString(),
          p_proof_hash: proofHash,
          p_enforce_unique_proof: enforceUniqueProof,
          p_payment_unique_id: expectedPaymentUniqueId,
        })
        if (rpcRes.status === 'OK') {
          invalidatePublicStateCache()
          return { ok: true, order: sanitizeOrderForPublic(mapDbRowToOrder(rpcRes.order), { maskPii: false }) }
        }

        // Best-effort cleanup of uploaded object if RPC rejected the transition
        await fetch(`${supabaseUrl}/storage/v1/object/payment-proofs/${resolvedStoragePath}`, {
          method: 'DELETE',
          headers: buildSupabaseHeaders(supabaseKey),
        }).catch(() => undefined)

        if (rpcRes.status === 'PAYMENT_ID_MISMATCH') {
          return {
            ok: false,
            status: 409,
            code: 'PAYMENT_ID_MISMATCH',
            error: `ID Pembayaran unik tidak cocok (${rpcRes.expectedPaymentUniqueId || ''}). Silakan muat ulang halaman pembayaran.`,
          }
        }
        if (rpcRes.status === 'ALREADY_SUBMITTED') {
          return { ok: false, status: 409, error: 'Bukti pembayaran untuk pesanan ini sudah diterima (maksimal 1x pengiriman) dan sedang diverifikasi panitia.' }
        }
        if (rpcRes.status === 'ALREADY_PAID') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah disetujui dan lunas.' }
        }
        if (rpcRes.status === 'REJECTED' || rpcRes.status === 'CANCELLED') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah ditolak atau dibatalkan.' }
        }
        if (rpcRes.status === 'BUYER_HAS_UNVERIFIED_ORDER' || rpcRes.status === 'DUPLICATE_BIODATA') {
          const conflictStatus =
            rpcRes.paymentStatus || (rpcRes.status === 'DUPLICATE_BIODATA' ? 'PAID' : 'WAITING_VERIFICATION')
          const err = buildDuplicateBiodataError(
            conflictStatus,
            rpcRes.matchTarget || rpcRes.matchType || 'buyer_contact',
            rpcRes.matchedName || '',
          )
          return { ok: false, status: 409, code: err.code, error: err.error }
        }
        if (rpcRes.status === 'PROMO_QUOTA_EXHAUSTED') {
        return {
          ok: false,
          status: 409,
          code: 'WAVE_PRICE_CHANGED',
          error: 'Kuota Promo Natal & Tahun Baru (50 tiket) sudah penuh oleh peserta lain.',
        }
      }
      if (rpcRes.status === 'EXPIRED_NO_QUOTA') {
          return { ok: false, status: 409, error: 'Batas waktu 10 menit telah habis dan kuota gelombang/kategori sudah terisi pembeli lain.' }
        }
        if (rpcRes.status === 'SALES_CLOSED_EXPIRED') {
          return { ok: false, status: 409, code: 'SALES_CLOSED', error: 'Batas waktu 10 menit telah habis dan periode penjualan tiket sudah ditutup.' }
        }
        if (rpcRes.status === 'VOUCHER_ALREADY_USED') {
          return { ok: false, status: 409, code: 'VOUCHER_ALREADY_USED', error: 'Kode voucher pada pesanan kedaluwarsa ini sudah digunakan oleh pesanan lain.' }
        }
        return { ok: false, status: 404, error: 'Pesanan tidak ditemukan atau sudah tidak berlaku.' }
      }

      return withMutex(() => {
        const row = mem.orders.find((o) => o.order_id === orderId && o.booking_code === bookingCode)
        if (!row) {
          return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        }
        if (row.payment_status === 'PAID') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah disetujui dan lunas.' }
        }
        if (row.payment_status === 'WAITING_VERIFICATION') {
          return { ok: false, status: 409, error: 'Bukti pembayaran untuk pesanan ini sudah diterima (maksimal 1x pengiriman) dan sedang diverifikasi panitia.' }
        }
        if (row.payment_status === 'REJECTED' || row.payment_status === 'CANCELLED') {
          return { ok: false, status: 409, error: 'Pesanan ini telah ditolak atau dibatalkan.' }
        }
        if (
          expectedPaymentUniqueId &&
          row.payment_unique_id &&
          String(row.payment_unique_id).toUpperCase() !== expectedPaymentUniqueId
        ) {
          return {
            ok: false,
            status: 409,
            code: 'PAYMENT_ID_MISMATCH',
            error: `ID Pembayaran unik tidak cocok dengan sesi pesanan aktif (${row.payment_unique_id}). Muat ulang halaman sebelum mengunggah bukti.`,
          }
        }

        const resolvedMemPath = row.payment_unique_id
          ? `${safeOrderSegment}-${String(row.payment_unique_id).replace(/[^A-Za-z0-9_-]/g, '')}-${nowMs}-${storageNonce}.${ext}`
          : storagePath

        // Late-upload grace check (active holds <10m can still complete upload after close, expired holds must pass schedule/wave/biodata/quota checks)
        if (row.payment_status === 'EXPIRED' || (row.payment_status === 'PENDING_PROOF' && Date.parse(row.expires_at) <= nowMs)) {
          const currentMemState = {
            salesMode: mem.salesMode,
            tiers: memBuildWaveAndGiveawayStats(mem.tiers, nowMs).tiers,
            categories: memComputeCategories(nowMs),
          }
          if (isExpiredHoldBlockedBySchedule(row, currentMemState, nowMs)) {
            row.payment_status = 'EXPIRED'
            row.updated_at = new Date(nowMs).toISOString()
            return { ok: false, status: 409, code: 'SALES_CLOSED', error: 'Batas waktu 10 menit dan periode gelombang pesanan ini telah berakhir. Silakan buat pesanan baru pada gelombang aktif.' }
          }
          const biodataConflict = findBiodataConflict(
            mem.orders,
            {
              buyerName: row.buyer_name || normalizePersonName(row.buyer?.fullName),
              buyer: row.buyer,
              buyerEmail: row.buyer_email,
              buyerPhone: row.buyer_phone,
              participants: Array.isArray(row.participants) ? row.participants : [],
            },
            nowMs,
            row.order_id,
          )
          if (biodataConflict) {
            const err = buildDuplicateBiodataError(
              biodataConflict.paymentStatus,
              biodataConflict.matchTarget,
              biodataConflict.matchedName,
            )
            return { ok: false, status: 409, code: err.code, error: err.error }
          }
          const stats = memComputeCategories(nowMs)
          const frAvail = stats.find((c) => c.id === 'funrun')?.availableCount ?? 0
          const kdAvail = stats.find((c) => c.id === 'kiddash')?.availableCount ?? 0
          if ((row.funrun_qty > 0 && row.funrun_qty > frAvail) || (row.kiddash_qty > 0 && row.kiddash_qty > kdAvail)) {
            row.payment_status = 'EXPIRED'
            return { ok: false, status: 409, error: 'Batas waktu 10 menit telah habis dan kuota terakhir sudah diambil pembeli lain.' }
          }
          if (row.promo_code) {
            const promoConflict = mem.orders.find(
              (other) =>
                other.order_id !== row.order_id &&
                normalizeEb1VoucherCode(other.promo_code) === normalizeEb1VoucherCode(row.promo_code) &&
                (other.payment_status === 'PAID' ||
                  other.payment_status === 'WAITING_VERIFICATION' ||
                  (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)),
            )
            if (promoConflict) {
              row.payment_status = 'EXPIRED'
              return { ok: false, status: 409, code: 'VOUCHER_ALREADY_USED', error: `Kode voucher ${row.promo_code} pada pesanan kedaluwarsa ini sudah digunakan oleh pesanan lain.` }
            }
          }
          if (row.funrun_qty > 0 && !isSpecialPromoOrderRow(row)) {
            if (row.tier_id === NATAL_PROMO_SERVER_CONFIG.id) {
              let frPromoByOthers = 0
              for (const other of mem.orders) {
                if (other.order_id === row.order_id || isSpecialPromoOrderRow(other)) continue
                if (other.tier_id !== NATAL_PROMO_SERVER_CONFIG.id || !(other.funrun_qty > 0)) continue
                if (
                  other.payment_status === 'WAITING_VERIFICATION' ||
                  other.payment_status === 'PAID' ||
                  (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)
                ) {
                  frPromoByOthers += Number(other.funrun_qty) || 0
                }
              }
              if (frPromoByOthers + row.funrun_qty > NATAL_PROMO_SERVER_CONFIG.funrunTotalSlots) {
                row.payment_status = 'EXPIRED'
                return { ok: false, status: 409, code: 'WAVE_PRICE_CHANGED', error: 'Batas waktu 10 menit telah habis dan kuota Promo Natal Umum 5K (50 tiket) sudah penuh diambil pembeli lain.' }
              }
            } else {
              const targetWave = mem.tiers.find((t) => t.id === row.tier_id)
              const waveCap = Number(targetWave?.waveQuota) || 0
              if (waveCap > 0) {
                let waveUsedByOthers = 0
                for (const other of mem.orders) {
                  if (other.order_id === row.order_id || isSpecialPromoOrderRow(other)) continue
                  if (other.tier_id !== row.tier_id || !(other.funrun_qty > 0)) continue
                  if (
                    other.payment_status === 'WAITING_VERIFICATION' ||
                    other.payment_status === 'PAID' ||
                    (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)
                  ) {
                    waveUsedByOthers += Number(other.funrun_qty) || 0
                  }
                }
                if (waveUsedByOthers + row.funrun_qty > waveCap) {
                  row.payment_status = 'EXPIRED'
                  return { ok: false, status: 409, error: 'Batas waktu 10 menit telah habis dan kuota gelombang ini sudah diambil pembeli lain.' }
                }
              }
            }
          }
          const rowPromoKdQty = getPromoKiddashQtyFromRow(row)
          if (rowPromoKdQty > 0) {
            let kdPromoByOthers = 0
            for (const other of mem.orders) {
              if (other.order_id === row.order_id || isSpecialPromoOrderRow(other)) continue
              const qKd = getPromoKiddashQtyFromRow(other)
              if (qKd <= 0) continue
              if (
                other.payment_status === 'WAITING_VERIFICATION' ||
                other.payment_status === 'PAID' ||
                (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)
              ) {
                kdPromoByOthers += qKd
              }
            }
            if (kdPromoByOthers + rowPromoKdQty > NATAL_PROMO_SERVER_CONFIG.kiddashTotalSlots) {
              row.payment_status = 'EXPIRED'
              return { ok: false, status: 409, code: 'WAVE_PRICE_CHANGED', error: 'Batas waktu 10 menit telah habis dan kuota Promo Natal Kids Dash 1K (50 tiket) sudah penuh diambil pembeli lain.' }
            }
          }
        }

        mem.proofs.set(resolvedMemPath, { mimeType, data: Buffer.from(buf) })
        row.payment_method = method
        row.payment_status = 'WAITING_VERIFICATION'
        row.proof_storage_path = resolvedMemPath
        row.proof_mime_type = mimeType
        row.proof_hash = proofHash
        row.proof_sender_name = senderName || null
        row.proof_note = note || null
        row.proof_uploaded_at = new Date(nowMs).toISOString()
        row.updated_at = new Date(nowMs).toISOString()

        return { ok: true, order: sanitizeOrderForPublic(mapDbRowToOrder(row), { maskPii: false }) }
      })
    },

    async adminAttachPaymentProof(input, nowMs = Date.now()) {
      const orderId = cleanText(input?.orderId, 40)
      const senderName = cleanText(input?.senderName, 80)
      const note = cleanText(input?.note, 160) || 'Bukti transfer dari WhatsApp diunggah oleh panitia'
      const approveImmediately = Boolean(input?.approveImmediately)

      if (!STRICT_ORDER_ID_REGEX.test(orderId)) {
        return { ok: false, status: 400, error: 'Format Order ID tidak valid.' }
      }
      if (senderName.length < 2) {
        return { ok: false, status: 400, error: 'Nama pengirim bukti bayar wajib diisi (min. 2 karakter).' }
      }

      const prep = prepareProofImagePayload({
        orderId,
        paymentUniqueId: 'ADM',
        imageBuffer: input?.imageBuffer,
        nowMs,
      })
      if (!prep.ok) return prep
      const { buf, mimeType, proofHash, safeOrderSegment, ext, storageNonce } = prep

      if (useSupabase) {
        const existingRows = await sbRest(
          `orders?order_id=eq.${encodeURIComponent(orderId)}&select=order_id,booking_code,payment_status,payment_unique_id`,
          { method: 'GET' },
        )
        const existing = existingRows?.[0]
        if (!existing) {
          return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        }
        if (existing.payment_status === 'PAID') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah disetujui dan lunas.' }
        }
        if (existing.payment_status === 'WAITING_VERIFICATION') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah memiliki bukti pembayaran.' }
        }
        if (existing.payment_status === 'REJECTED' || existing.payment_status === 'CANCELLED') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah ditolak atau dibatalkan.' }
        }

        const resolvedPath = `${safeOrderSegment}-${String(existing.payment_unique_id || 'ADM').replace(/[^A-Za-z0-9_-]/g, '')}-${nowMs}-${storageNonce}.${ext}`
        const upRes = await fetch(`${supabaseUrl}/storage/v1/object/payment-proofs/${resolvedPath}`, {
          method: 'POST',
          headers: buildSupabaseHeaders(supabaseKey, {
            'Content-Type': mimeType,
            'x-upsert': 'false',
          }),
          body: buf,
        })
        if (!upRes.ok) {
          return { ok: false, status: 500, error: 'Gagal menyimpan gambar bukti pembayaran ke server.' }
        }

        const cleanupStorage = () =>
          fetch(`${supabaseUrl}/storage/v1/object/payment-proofs/${resolvedPath}`, {
            method: 'DELETE',
            headers: buildSupabaseHeaders(supabaseKey),
          }).catch(() => undefined)

        let rpcRes
        try {
          rpcRes = await sbRpc('admin_attach_order_proof', {
            p_order_id: orderId,
            p_payment_method: 'qris_statis',
            p_storage_path: resolvedPath,
            p_mime_type: mimeType,
            p_sender_name: senderName,
            p_note: note,
            p_now: new Date(nowMs).toISOString(),
            p_proof_hash: proofHash,
          })
        } catch (err) {
          // Graceful fallback if new admin RPC hasn't been applied in Supabase SQL Editor yet
          const msg = err instanceof Error ? err.message : String(err)
          if (msg.includes('admin_attach_order_proof')) {
            rpcRes = await sbRpc('submit_order_proof', {
              p_order_id: orderId,
              p_booking_code: existing.booking_code,
              p_payment_method: 'qris_statis',
              p_storage_path: resolvedPath,
              p_mime_type: mimeType,
              p_sender_name: senderName,
              p_note: note,
              p_now: new Date(nowMs).toISOString(),
              p_proof_hash: proofHash,
              p_enforce_unique_proof: false,
              p_payment_unique_id: existing.payment_unique_id || null,
            })
          } else {
            await cleanupStorage()
            throw err
          }
        }

        if (rpcRes.status !== 'OK') {
          await cleanupStorage()
          if (rpcRes.status === 'QUOTA_EXCEEDED_MUST_INCREASE' || rpcRes.status === 'EXPIRED_NO_QUOTA') {
            return {
              ok: false,
              status: 409,
              code: 'QUOTA_EXCEEDED_MUST_INCREASE',
              error: 'Kuota kategori sudah penuh oleh peserta lain. Naikkan kuota kategori terlebih dahulu jika ingin menyetujui pesanan ini.',
            }
          }
          if (rpcRes.status === 'SALES_CLOSED_EXPIRED') {
            return {
              ok: false,
              status: 409,
              error: 'Periode gelombang pesanan sudah berakhir. Jalankan pembaruan supabase/schema.sql (admin_attach_order_proof) atau tingkatkan kuota jika ingin memulihkan pesanan lewat Admin.',
            }
          }
          if (rpcRes.status === 'VOUCHER_ALREADY_USED') {
            return {
              ok: false,
              status: 409,
              code: 'VOUCHER_ALREADY_USED',
              error: 'Kode voucher pada pesanan kedaluwarsa ini sudah digunakan oleh pesanan lain.',
            }
          }
          return { ok: false, status: 409, error: 'Pesanan tidak dapat diunggah buktinya pada status saat ini.' }
        }

        invalidatePublicStateCache()
        if (approveImmediately) {
          const decided = await this.adminReviewOrder(
            { orderId, decision: 'APPROVE', originHeaders: input?.originHeaders },
            nowMs,
          )
          if (decided.ok) {
            return { ok: true, approved: true, order: decided.order }
          }
          return {
            ok: false,
            status: decided.status || 409,
            code: decided.code,
            error: `Bukti tersimpan (Menunggu Verifikasi), namun persetujuan otomatis tertahan: ${decided.error}`,
            order: mapDbRowToOrder(rpcRes.order),
          }
        }
        const mapped = mapDbRowToOrder(rpcRes.order)
        delete mapped.holdSecret
        return { ok: true, approved: false, order: mapped }
      }

      // Memory mode
      const attachOut = await withMutex(() => {
        memSweepExpired(nowMs)
        const row = mem.orders.find((o) => o.order_id === orderId)
        if (!row) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        if (row.payment_status === 'PAID') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah disetujui dan lunas.' }
        }
        if (row.payment_status === 'WAITING_VERIFICATION') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah memiliki bukti pembayaran.' }
        }
        if (row.payment_status === 'REJECTED' || row.payment_status === 'CANCELLED') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah ditolak atau dibatalkan.' }
        }

        if (row.promo_code) {
          const promoConflict = mem.orders.find(
            (other) =>
              other.order_id !== row.order_id &&
              normalizeEb1VoucherCode(other.promo_code) === normalizeEb1VoucherCode(row.promo_code) &&
              (other.payment_status === 'PAID' ||
                other.payment_status === 'WAITING_VERIFICATION' ||
                (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)),
          )
          if (promoConflict) {
            return {
              ok: false,
              status: 409,
              code: 'VOUCHER_ALREADY_USED',
              error: `Kode voucher ${row.promo_code} pada pesanan ini sudah dipakai pesanan aktif/lunas lainnya.`,
            }
          }
        }

        for (const cat of mem.categories) {
          const reqQty = cat.id === 'funrun' ? row.funrun_qty : row.kiddash_qty
          if (reqQty <= 0) continue
          let otherUsed = 0
          for (const other of mem.orders) {
            if (other.order_id === row.order_id) continue
            const q = cat.id === 'funrun' ? other.funrun_qty : other.kiddash_qty
            if (
              other.payment_status === 'WAITING_VERIFICATION' ||
              other.payment_status === 'PAID' ||
              (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)
            ) {
              otherUsed += q
            }
          }
          if (otherUsed + reqQty > cat.quota) {
            return {
              ok: false,
              status: 409,
              code: 'QUOTA_EXCEEDED_MUST_INCREASE',
              error: `Kuota ${cat.name} sudah penuh oleh peserta lain. Naikkan kuota kategori terlebih dahulu jika ingin menyetujui pesanan ini.`,
            }
          }
        }

        const resolvedPath = row.payment_unique_id
          ? `${safeOrderSegment}-${String(row.payment_unique_id).replace(/[^A-Za-z0-9_-]/g, '')}-${nowMs}-${storageNonce}.${ext}`
          : `${safeOrderSegment}-ADM-${nowMs}-${storageNonce}.${ext}`
        mem.proofs.set(resolvedPath, { mimeType, data: Buffer.from(buf) })
        row.payment_method = 'qris_statis'
        row.payment_status = 'WAITING_VERIFICATION'
        row.proof_storage_path = resolvedPath
        row.proof_mime_type = mimeType
        row.proof_hash = proofHash
        row.proof_sender_name = senderName
        row.proof_note = note
        row.proof_uploaded_at = new Date(nowMs).toISOString()
        row.updated_at = new Date(nowMs).toISOString()

        const mapped = mapDbRowToOrder(row)
        delete mapped.holdSecret
        return { ok: true, order: mapped }
      })

      if (!attachOut.ok) return attachOut
      if (approveImmediately) {
        const decided = await this.adminReviewOrder(
          { orderId, decision: 'APPROVE', originHeaders: input?.originHeaders },
          nowMs,
        )
        if (decided.ok) {
          return { ok: true, approved: true, order: decided.order }
        }
        return {
          ok: false,
          status: decided.status || 409,
          code: decided.code,
          error: decided.error,
          order: attachOut.order,
        }
      }
      return { ok: true, approved: false, order: attachOut.order }
    },

    async applyEb1VoucherToOrder(input, nowMs = Date.now()) {
      const orderId = cleanText(input?.orderId, 40)
      const bookingCode = cleanText(input?.bookingCode, 20).toUpperCase()
      const promoCode = normalizeEb1VoucherCode(input?.promoCode)

      if (!STRICT_ORDER_ID_REGEX.test(orderId) || bookingCode.length < 4) {
        return { ok: false, status: 400, error: 'Order ID atau Kode Booking tidak valid.' }
      }
      if (!isOfficialEb1VoucherCode(promoCode)) {
        return { ok: false, status: 400, code: 'INVALID_VOUCHER', error: 'Kode voucher tidak valid atau tidak terdaftar.' }
      }

      if (useSupabase) {
        const res = await sbRpc('apply_eb1_voucher', {
          p_order_id: orderId,
          p_booking_code: bookingCode,
          p_promo_code: promoCode,
          p_now: new Date(nowMs).toISOString(),
        })
        if (res.status === 'OK') {
          invalidatePublicStateCache()
          return { ok: true, order: sanitizeOrderForPublic(mapDbRowToOrder(res.order), { maskPii: false }) }
        }
        if (res.status === 'VOUCHER_ALREADY_USED') {
          return { ok: false, status: 409, code: 'VOUCHER_ALREADY_USED', error: `Kode voucher ${promoCode} sudah digunakan atau sedang dipakai pesanan lain.` }
        }
        if (res.status === 'INVALID_TICKET_ELIGIBILITY') {
          return { ok: false, status: 400, error: 'Voucher Early Bird I (Rp 135.000) hanya berlaku untuk 1 tiket Umum 5K per pemesanan.' }
        }
        if (res.status === 'ALREADY_APPLIED') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah menggunakan kode voucher/promo.' }
        }
        return { ok: false, status: 409, error: res.error || 'Voucher tidak dapat diterapkan pada status pesanan saat ini.' }
      }

      return withMutex(() => {
        memSweepExpired(nowMs)
        const row = mem.orders.find((o) => o.order_id === orderId && o.booking_code === bookingCode)
        if (!row) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        if (row.payment_status !== 'PENDING_PROOF' || Date.parse(row.expires_at) <= nowMs) {
          return { ok: false, status: 409, error: 'Voucher hanya dapat diterapkan sebelum pembayaran diunggah dan sebelum batas waktu 10 menit berakhir.' }
        }
        if (row.is_giveaway || row.promo_code) {
          return { ok: false, status: 409, error: 'Pesanan ini sudah menggunakan kode promo/voucher.' }
        }
        if (Number(row.funrun_qty) !== 1 || Number(row.kiddash_qty) !== 0 || Number(row.quantity) !== 1) {
          return {
            ok: false,
            status: 400,
            error: 'Voucher Early Bird I (Rp 135.000) hanya berlaku untuk 1 tiket Umum 5K per pemesanan.',
          }
        }
        const conflict = mem.orders.find(
          (o) =>
            o.order_id !== row.order_id &&
            normalizeEb1VoucherCode(o.promo_code) === promoCode &&
            (o.payment_status === 'PAID' ||
              o.payment_status === 'WAITING_VERIFICATION' ||
              (o.payment_status === 'PENDING_PROOF' && Date.parse(o.expires_at) > nowMs)),
        )
        if (conflict) {
          return {
            ok: false,
            status: 409,
            code: 'VOUCHER_ALREADY_USED',
            error: `Kode voucher ${promoCode} sudah digunakan atau sedang dipakai pesanan lain.`,
          }
        }

        row.promo_code = promoCode
        row.tier_id = 'war-ticket'
        row.tier_name = 'Early Bird I'
        row.unit_price = EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price
        row.subtotal = EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price
        row.total_amount = EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price
        row.participants = (Array.isArray(row.participants) ? row.participants : []).map((p) => ({
          ...p,
          unitPrice: EARLY_BIRD_1_VOUCHER_SERVER_CONFIG.price,
        }))
        row.updated_at = new Date(nowMs).toISOString()

        return { ok: true, order: sanitizeOrderForPublic(mapDbRowToOrder(row), { maskPii: false }) }
      })
    },

    async claimGiveawayCode(input, nowMs = Date.now()) {
      const orderId = cleanText(input?.orderId, 40)
      const bookingCode = cleanText(input?.bookingCode, 20).toUpperCase()
      const promoCode = normalizeReferralCode(input?.promoCode)
      const senderName = cleanText(input?.senderName, 80)

      if (!STRICT_ORDER_ID_REGEX.test(orderId) || bookingCode.length < 4) {
        return { ok: false, status: 400, error: 'Order ID atau Kode Booking tidak valid.' }
      }
      if (!isOfficialReferralCode(promoCode)) {
        return { ok: false, status: 400, error: 'Kode referal tidak valid atau tidak terdaftar.' }
      }
      const activeFromMs = parseTierDateMs(GIVEAWAY_SERVER_CONFIG.activeFrom)
      const activeUntilMs = Date.parse('2027-01-10T23:59:59+07:00')
      if (nowMs < activeFromMs) {
        return {
          ok: false,
          status: 400,
          error: 'Kode referal gratis baru dapat diklaim mulai tanggal 9 Desember 2026.',
        }
      }
      if (nowMs > activeUntilMs) {
        return {
          ok: false,
          status: 400,
          error: 'Periode klaim kode referal gratis telah berakhir.',
        }
      }

      if (useSupabase) {
        const res = await sbRpc('claim_giveaway_order', {
          p_order_id: orderId,
          p_booking_code: bookingCode,
          p_promo_code: promoCode,
          p_sender_name: senderName,
          p_now: new Date(nowMs).toISOString(),
        })
        if (res.status === 'OK') {
          invalidatePublicStateCache()
          return { ok: true, order: sanitizeOrderForPublic(mapDbRowToOrder(res.order), { maskPii: false }) }
        }
        if (res.status === 'REFERRAL_CODE_USED') {
          return {
            ok: false,
            status: 409,
            error: `Kode referal ${promoCode} sudah digunakan.`,
          }
        }
        if (res.status === 'GIVEAWAY_FULL') {
          return {
            ok: false,
            status: 409,
            error: 'Maaf, seluruh kuota kode referal gratis sudah digunakan.',
          }
        }
        if (res.status === 'INVALID_TICKET_ELIGIBILITY') {
          return {
            ok: false,
            status: 400,
            error: 'Kode referal gratis hanya berlaku untuk 1 tiket kategori Umum 5K per pemesanan.',
          }
        }
        if (res.status === 'BUYER_HAS_UNVERIFIED_ORDER' || res.status === 'DUPLICATE_BIODATA') {
          const conflictStatus =
            res.paymentStatus || (res.status === 'DUPLICATE_BIODATA' ? 'PAID' : 'WAITING_VERIFICATION')
          const err = buildDuplicateBiodataError(
            conflictStatus,
            res.matchTarget || res.matchType || 'buyer_contact',
            res.matchedName || '',
          )
          return { ok: false, status: 409, code: err.code, error: err.error }
        }
        if (res.status === 'EXPIRED_NO_QUOTA') {
          return { ok: false, status: 409, error: 'Batas waktu 10 menit habis dan slot sudah terisi.' }
        }
        return { ok: false, status: 409, error: res.error || 'Klaim kode referal tidak dapat diproses pada status pesanan ini.' }
      }

      return withMutex(() => {
        const row = mem.orders.find((o) => o.order_id === orderId && o.booking_code === bookingCode)
        if (!row) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        if (row.payment_status === 'PAID') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah disetujui dan lunas.' }
        }
        if (row.payment_status === 'WAITING_VERIFICATION') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah masuk tahap verifikasi panitia.' }
        }
        if (row.payment_status === 'REJECTED' || row.payment_status === 'CANCELLED') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah ditolak atau dibatalkan.' }
        }
        if (row.is_giveaway || (row.promo_code && String(row.promo_code).trim() !== '')) {
          return {
            ok: false,
            status: 409,
            error: 'Pesanan ini sudah menggunakan kode voucher/promo dan tidak dapat digabung.',
          }
        }
        if (Number(row.funrun_qty) !== 1 || Number(row.kiddash_qty) !== 0 || Number(row.quantity) !== 1) {
          return {
            ok: false,
            status: 400,
            error:
              'Kode referal gratis hanya berlaku untuk 1 tiket kategori Umum 5K per pemesanan. Lepas kunci slot terlebih dahulu jika ingin memesan 1 tiket Umum 5K.',
          }
        }

        if (row.payment_status === 'EXPIRED' || (row.payment_status === 'PENDING_PROOF' && Date.parse(row.expires_at) <= nowMs)) {
          const biodataConflict = findBiodataConflict(
            mem.orders,
            {
              buyerName: row.buyer_name || normalizePersonName(row.buyer?.fullName),
              buyer: row.buyer,
              buyerEmail: row.buyer_email,
              buyerPhone: row.buyer_phone,
              participants: Array.isArray(row.participants) ? row.participants : [],
            },
            nowMs,
            row.order_id,
          )
          if (biodataConflict) {
            const err = buildDuplicateBiodataError(
              biodataConflict.paymentStatus,
              biodataConflict.matchTarget,
              biodataConflict.matchedName,
            )
            return { ok: false, status: 409, code: err.code, error: err.error }
          }
          const stats = memComputeCategories(nowMs)
          const frAvail = stats.find((c) => c.id === 'funrun')?.availableCount ?? 0
          if (row.funrun_qty > frAvail) {
            row.payment_status = 'EXPIRED'
            return { ok: false, status: 409, error: 'Batas waktu 10 menit telah habis dan kuota terakhir sudah diambil pembeli lain.' }
          }
        }

        const usedBySameCode = mem.orders.some(
          (o) =>
            o.order_id !== row.order_id &&
            normalizeReferralCode(o.promo_code) === promoCode &&
            (o.payment_status === 'WAITING_VERIFICATION' || o.payment_status === 'PAID'),
        )
        if (usedBySameCode) {
          return {
            ok: false,
            status: 409,
            error: `Kode referal ${promoCode} sudah digunakan.`,
          }
        }

        const giveawayUsed = mem.orders
          .filter(
            (o) =>
              o.order_id !== row.order_id &&
              isReferralOrderRow(o) &&
              (o.payment_status === 'WAITING_VERIFICATION' || o.payment_status === 'PAID'),
          )
          .reduce((acc, o) => acc + Math.max(1, Number(o.funrun_qty) || 1), 0)
        if (giveawayUsed >= GIVEAWAY_SERVER_CONFIG.totalSlots) {
          return {
            ok: false,
            status: 409,
            error: 'Maaf, seluruh kuota kode referal gratis sudah digunakan.',
          }
        }

        row.is_giveaway = true
        row.promo_code = promoCode
        row.subtotal = 0
        row.unique_code = 0
        row.total_amount = 0
        row.unit_price = 0
        row.participants = (Array.isArray(row.participants) ? row.participants : []).map((p) => ({
          ...p,
          unitPrice: 0,
        }))
        row.payment_method = 'giveaway_code'
        row.payment_status = 'WAITING_VERIFICATION'
        row.proof_sender_name = senderName || row.buyer?.fullName || null
        row.proof_note = `Klaim Tiket Gratis (Kode Referal: ${promoCode})`
        row.proof_uploaded_at = new Date(nowMs).toISOString()
        row.updated_at = new Date(nowMs).toISOString()

        return { ok: true, order: sanitizeOrderForPublic(mapDbRowToOrder(row), { maskPii: false }) }
      })
    },

    async cancelOrderHold(input, nowMs = Date.now()) {
      const orderId = cleanText(input?.orderId, 40)
      const bookingCode = cleanText(input?.bookingCode, 20).toUpperCase()
      const holdSecret = cleanText(input?.holdSecret, 80)

      if (!holdSecret) {
        return { ok: false, status: 403, error: 'Tidak memiliki izin untuk membatalkan kunci kuota ini.' }
      }

      if (useSupabase) {
        const res = await sbRpc('cancel_order_hold', {
          p_order_id: orderId,
          p_booking_code: bookingCode,
          p_hold_secret: holdSecret,
          p_now: new Date(nowMs).toISOString(),
        })
        invalidatePublicStateCache()
        if (res.status === 'CANCELLED') return { ok: true }
        if (res.status === 'FORBIDDEN') return { ok: false, status: 403, error: 'Token sesi pembatalan tidak cocok.' }
        return { ok: false, status: 400, error: 'Pesanan tidak dapat dibatalkan.' }
      }

      return withMutex(() => {
        const row = mem.orders.find((o) => o.order_id === orderId && o.booking_code === bookingCode)
        if (!row) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        if (row.hold_secret !== holdSecret) {
          return { ok: false, status: 403, error: 'Token sesi pembatalan tidak cocok.' }
        }
        if (row.payment_status !== 'PENDING_PROOF') {
          return { ok: false, status: 400, error: 'Hanya pesanan yang belum mengunggah bukti bayar yang dapat dibatalkan.' }
        }
        row.payment_status = 'CANCELLED'
        row.updated_at = new Date(nowMs).toISOString()
        return { ok: true }
      })
    },

    async addWaitlist(entry, nowMs = Date.now()) {
      const name = cleanText(entry?.name, 80)
      const email = cleanEmail(entry?.email)
      const phone = cleanPhone(entry?.phone)
      const categoryId = entry?.categoryId === 'kiddash' ? 'kiddash' : 'funrun'
      if (name.length < 2 || !EMAIL_REGEX.test(email) || phone.length < 9) {
        return { ok: false, status: 400, error: 'Data pendaftaran pengingat tidak lengkap.' }
      }
      const item = {
        id: `WL-${nowMs}-${randomCode(4)}`,
        name,
        email,
        phone,
        categoryId,
        createdAt: new Date(nowMs).toISOString(),
      }

      if (useSupabase) {
        const rows = await sbRest('event_settings?id=eq.1&select=waitlist', { method: 'GET' })
        const current = Array.isArray(rows?.[0]?.waitlist) ? rows[0].waitlist : []
        const updated = [item, ...current.filter((w) => w.email !== email)].slice(0, 600)
        await sbRest('event_settings', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ id: 1, waitlist: updated, updated_at: new Date(nowMs).toISOString() }),
        })
        return { ok: true, entry: item }
      }

      return withMutex(() => {
        mem.waitlist = [item, ...mem.waitlist.filter((w) => w.email !== email)].slice(0, 600)
        return { ok: true, entry: item }
      })
    },

    async getAdminSnapshot(nowMs = Date.now()) {
      if (useSupabase) {
        await sbRpc('sweep_expired_orders', { p_now: new Date(nowMs).toISOString() }).catch(() => undefined)
        const pub = await this.getPublicState(nowMs, { bypassCache: true })
        const [orderRows, settingRows] = await Promise.all([
          sbRest('orders?select=*&order=created_at.desc&limit=5000', { method: 'GET' }),
          sbRest('event_settings?id=eq.1&select=*', { method: 'GET' }),
        ])
        const orders = (orderRows || []).map((r) => {
          const mapped = mapDbRowToOrder(r)
          delete mapped.holdSecret
          return mapped
        })
        return {
          storageMode: 'supabase',
          salesMode: pub.salesMode,
          tiers: pub.tiers,
          categories: pub.categories,
          giveaway: pub.giveaway,
          voucherProgram: pub.voucherProgram,
          natalPromo: pub.natalPromo,
          orders,
          waitlist: settingRows?.[0]?.waitlist || [],
          paymentInfo,
        }
      }

      return withMutex(() => {
        memSweepExpired(nowMs)
        const { tiers, giveaway, voucherProgram, natalPromo } = memBuildWaveAndGiveawayStats(mem.tiers, nowMs)
        return {
          storageMode: 'memory',
          salesMode: mem.salesMode,
          tiers,
          categories: memComputeCategories(nowMs),
          giveaway,
          voucherProgram,
          natalPromo,
          orders: mem.orders.map((r) => {
            const mapped = mapDbRowToOrder(r)
            delete mapped.holdSecret
            return mapped
          }),
          waitlist: structuredClone(mem.waitlist),
          paymentInfo,
        }
      })
    },

    async getProofImage(orderId) {
      const cleanId = cleanText(orderId, 40)
      if (useSupabase) {
        const rows = await sbRest(`orders?order_id=eq.${encodeURIComponent(cleanId)}&select=proof_storage_path,proof_mime_type`, {
          method: 'GET',
        })
        const row = rows?.[0]
        if (!row?.proof_storage_path) {
          return { ok: false, status: 404, error: 'Bukti pembayaran tidak ditemukan.' }
        }
        const dl = await fetch(`${supabaseUrl}/storage/v1/object/payment-proofs/${row.proof_storage_path}`, {
          headers: buildSupabaseHeaders(supabaseKey),
        })
        if (!dl.ok) {
          return { ok: false, status: 404, error: 'File gambar tidak ditemukan di storage.' }
        }
        const buf = Buffer.from(await dl.arrayBuffer())
        return { ok: true, mimeType: row.proof_mime_type || 'image/jpeg', data: buf }
      }

      return withMutex(() => {
        const row = mem.orders.find((o) => o.order_id === cleanId)
        if (!row?.proof_storage_path) {
          return { ok: false, status: 404, error: 'Bukti pembayaran belum diunggah.' }
        }
        const stored = mem.proofs.get(row.proof_storage_path)
        if (!stored) {
          return { ok: false, status: 404, error: 'Data gambar tidak ditemukan.' }
        }
        return { ok: true, mimeType: stored.mimeType, data: stored.data }
      })
    },

    async adminReviewOrder(input, nowMs = Date.now()) {
      const orderId = cleanText(input?.orderId, 40)
      const decision = String(input?.decision ?? '').toUpperCase() === 'REJECT' ? 'REJECT' : 'APPROVE'
      const reason = cleanText(input?.reason, 180)

      if (useSupabase) {
        const res = await sbRpc('admin_review_order', {
          p_order_id: orderId,
          p_decision: decision,
          p_reason: reason,
          p_now: new Date(nowMs).toISOString(),
        })
        if (res.status === 'NOT_FOUND') {
          return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        }
        if (decision === 'REJECT' && res.status === 'ALREADY_PAID') {
          return { ok: false, status: 409, error: 'Pesanan yang sudah disetujui LUNAS tidak dapat ditolak.' }
        }
        if (res.status === 'NO_PAYMENT_PROOF') {
          return {
            ok: false,
            status: 409,
            code: 'NO_PAYMENT_PROOF',
            error: 'Pesanan belum mengunggah bukti pembayaran QRIS yang valid atau status sudah tidak menunggu verifikasi.',
          }
        }
        if (res.status === 'QUOTA_EXCEEDED_MUST_INCREASE') {
          return {
            ok: false,
            status: 409,
            error: 'Kuota kategori sudah penuh oleh peserta lain. Naikkan kuota kategori terlebih dahulu jika ingin menyetujui pesanan ini.',
          }
        }
        invalidatePublicStateCache()
        let mapped = mapDbRowToOrder(res.order)
        if (res.status === 'APPROVED') {
          mapped = await populateApprovedETicketsAndDispatchEmail(mapped, env, input?.originHeaders)
          await sbRest(`orders?order_id=eq.${encodeURIComponent(orderId)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              participants: mapped.participants,
              eticket: mapped.eticket,
              updated_at: new Date().toISOString(),
            }),
          })
        }
        delete mapped.holdSecret
        return { ok: true, order: mapped }
      }

      // Memory mode
      const reviewOut = await withMutex(() => {
        memSweepExpired(nowMs)
        const row = mem.orders.find((o) => o.order_id === orderId)
        if (!row) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }

        if (decision === 'REJECT') {
          if (row.payment_status === 'PAID') {
            return { ok: false, status: 409, error: 'Pesanan yang sudah disetujui LUNAS tidak dapat ditolak.' }
          }
          row.payment_status = 'REJECTED'
          row.rejection_reason = reason || 'Bukti pembayaran tidak sesuai / dana belum masuk.'
          row.updated_at = new Date(nowMs).toISOString()
          const mapped = mapDbRowToOrder(row)
          delete mapped.holdSecret
          return { ok: true, justApproved: false, order: mapped, rawRow: row }
        }

        if (row.payment_status === 'PAID') {
          const mapped = mapDbRowToOrder(row)
          delete mapped.holdSecret
          return { ok: true, justApproved: false, order: mapped, rawRow: row }
        }

        const isFreeReferral = isReferralOrderRow(row) && Number(row.total_amount) === 0
        if (
          row.payment_status !== 'WAITING_VERIFICATION' ||
          (!isFreeReferral && (!row.proof_storage_path || !row.proof_uploaded_at))
        ) {
          return {
            ok: false,
            status: 409,
            code: 'NO_PAYMENT_PROOF',
            error: 'Pesanan belum mengunggah bukti pembayaran QRIS yang valid atau status sudah tidak menunggu verifikasi.',
          }
        }

        // Strict quota check excluding this row itself
        if (row.promo_code) {
          const promoConflict = mem.orders.find(
            (other) =>
              other.order_id !== row.order_id &&
              normalizeEb1VoucherCode(other.promo_code) === normalizeEb1VoucherCode(row.promo_code) &&
              (other.payment_status === 'PAID' ||
                other.payment_status === 'WAITING_VERIFICATION' ||
                (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)),
          )
          if (promoConflict) {
            return {
              ok: false,
              status: 409,
              code: 'VOUCHER_ALREADY_USED',
              error: `Kode voucher ${row.promo_code} pada pesanan ini sudah dipakai pesanan aktif/lunas lainnya.`,
            }
          }
        }

        for (const cat of mem.categories) {
          const reqQty = cat.id === 'funrun' ? row.funrun_qty : row.kiddash_qty
          if (reqQty <= 0) continue
          let otherUsed = 0
          for (const other of mem.orders) {
            if (other.order_id === row.order_id) continue
            const q = cat.id === 'funrun' ? other.funrun_qty : other.kiddash_qty
            if (
              other.payment_status === 'WAITING_VERIFICATION' ||
              other.payment_status === 'PAID' ||
              (other.payment_status === 'PENDING_PROOF' && Date.parse(other.expires_at) > nowMs)
            ) {
              otherUsed += q
            }
          }
          if (otherUsed + reqQty > cat.quota) {
            return {
              ok: false,
              status: 409,
              error: `Kuota ${cat.name} sudah penuh oleh peserta lain. Naikkan kuota kategori terlebih dahulu jika ingin menyetujui pesanan ini.`,
            }
          }
        }

        // Assign sequential BIBs
        const frCat = mem.categories.find((c) => c.id === 'funrun')
        const kdCat = mem.categories.find((c) => c.id === 'kiddash')
        row.participants = row.participants.map((p) => {
          if (p.assignedBibNumber) return p
          if (p.categoryId === 'kiddash' && kdCat) {
            const bib = `${kdCat.bibPrefix}-${kdCat.nextBibSeq}`
            kdCat.nextBibSeq += 1
            return { ...p, assignedBibNumber: bib }
          }
          const bib = `${frCat.bibPrefix}-${frCat.nextBibSeq}`
          frCat.nextBibSeq += 1
          return { ...p, assignedBibNumber: bib }
        })
        row.payment_status = 'PAID'
        row.rejection_reason = null
        row.verified_at = new Date(nowMs).toISOString()
        row.updated_at = new Date(nowMs).toISOString()

        return { ok: true, justApproved: true, order: mapDbRowToOrder(row), rawRow: row }
      })

      if (!reviewOut.ok) return reviewOut

      if (reviewOut.justApproved) {
        const enriched = await populateApprovedETicketsAndDispatchEmail(
          reviewOut.order,
          env,
          input?.originHeaders,
        )
        reviewOut.rawRow.participants = enriched.participants
        reviewOut.rawRow.eticket = enriched.eticket
        delete enriched.holdSecret
        return { ok: true, order: enriched }
      }

      return { ok: true, order: reviewOut.order }
    },

    async resendApprovedETicket(orderId, targetEmail, originHeaders) {
      const cleanId = cleanText(orderId, 40)
      if (useSupabase) {
        const rows = await sbRest(`orders?order_id=eq.${encodeURIComponent(cleanId)}&select=*`, { method: 'GET' })
        const row = rows?.[0]
        if (!row || row.payment_status !== 'PAID') {
          return { ok: false, status: 400, error: 'E-Ticket hanya dapat dikirim untuk pesanan yang sudah disetujui.' }
        }
        const mapped = mapDbRowToOrder(row)
        if (targetEmail && EMAIL_REGEX.test(cleanEmail(targetEmail))) {
          mapped.buyer = { ...mapped.buyer, email: cleanEmail(targetEmail) }
        }
        const updated = await populateApprovedETicketsAndDispatchEmail(mapped, env, originHeaders)
        await sbRest(`orders?order_id=eq.${encodeURIComponent(cleanId)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            participants: updated.participants,
            eticket: updated.eticket,
            updated_at: new Date().toISOString(),
          }),
        })
        delete updated.holdSecret
        return { ok: true, order: updated, message: updated.eticket.lastNote }
      }

      const row = mem.orders.find((o) => o.order_id === cleanId)
      if (!row || row.payment_status !== 'PAID') {
        return { ok: false, status: 400, error: 'E-Ticket hanya dapat dikirim untuk pesanan yang sudah disetujui.' }
      }
      const mapped = mapDbRowToOrder(row)
      if (targetEmail && EMAIL_REGEX.test(cleanEmail(targetEmail))) {
        mapped.buyer = { ...mapped.buyer, email: cleanEmail(targetEmail) }
      }
      const updated = await populateApprovedETicketsAndDispatchEmail(mapped, env, originHeaders)
      row.participants = updated.participants
      row.eticket = updated.eticket
      delete updated.holdSecret
      return { ok: true, order: updated, message: updated.eticket.lastNote }
    },

    /** Server-verified public E-Ticket resend: ONLY dispatches for genuine PAID orders strictly to stored buyer.email. */
    async resendPublicPaidETicket(orderId, bookingCode, originHeaders) {
      const cleanId = cleanText(orderId, 40)
      const cleanCode = cleanText(bookingCode, 20).toUpperCase()
      if (!STRICT_ORDER_ID_REGEX.test(cleanId) || cleanCode.length < 4) {
        return { ok: false, status: 400, error: 'Order ID atau Kode Booking tidak valid.' }
      }

      if (useSupabase) {
        const rows = await sbRest(
          `orders?order_id=eq.${encodeURIComponent(cleanId)}&booking_code=eq.${encodeURIComponent(cleanCode)}&select=*`,
          { method: 'GET' },
        )
        const row = rows?.[0]
        if (!row) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
        if (row.payment_status !== 'PAID') {
          return { ok: false, status: 409, error: 'E-Ticket hanya dapat dikirim setelah pembayaran disetujui panitia.' }
        }
        const mapped = mapDbRowToOrder(row)
        const updated = await populateApprovedETicketsAndDispatchEmail(mapped, env, originHeaders)
        await sbRest(`orders?order_id=eq.${encodeURIComponent(cleanId)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            participants: updated.participants,
            eticket: updated.eticket,
            updated_at: new Date().toISOString(),
          }),
        })
        return {
          ok: true,
          order: sanitizeOrderForPublic(updated, { maskPii: true }),
          message: updated.eticket.lastNote,
        }
      }

      const row = mem.orders.find((o) => o.order_id === cleanId && o.booking_code === cleanCode)
      if (!row) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' }
      if (row.payment_status !== 'PAID') {
        return { ok: false, status: 409, error: 'E-Ticket hanya dapat dikirim setelah pembayaran disetujui panitia.' }
      }
      const mapped = mapDbRowToOrder(row)
      const updated = await populateApprovedETicketsAndDispatchEmail(mapped, env, originHeaders)
      row.participants = updated.participants
      row.eticket = updated.eticket
      return {
        ok: true,
        order: sanitizeOrderForPublic(updated, { maskPii: true }),
        message: updated.eticket.lastNote,
      }
    },

    async adminUpdateConfig(input) {
      const action = input?.action
      if (useSupabase) {
        if (action === 'update_quota') {
          const catId = input?.categoryId === 'kiddash' ? 'kiddash' : 'funrun'
          const quota = Math.max(0, Math.round(Number(input?.quota) || 0))
          await sbRest(`race_categories?id=eq.${catId}`, {
            method: 'PATCH',
            body: JSON.stringify({ quota, updated_at: new Date().toISOString() }),
          })
          invalidatePublicStateCache()
          return { ok: true }
        }
        if (action === 'update_category_schedule') {
          const catId = input?.categoryId === 'kiddash' ? 'kiddash' : 'funrun'
          const salesMode = ['auto', 'manual_open', 'manual_closed'].includes(input?.salesMode)
            ? input.salesMode
            : 'auto'
          const openAt = cleanText(String(input?.openAt ?? ''), 32)
          const closeAt = cleanText(String(input?.closeAt ?? ''), 32)
          await sbRest(`race_categories?id=eq.${catId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              sales_mode: salesMode,
              open_at: openAt,
              close_at: closeAt,
              updated_at: new Date().toISOString(),
            }),
          })
          invalidatePublicStateCache()
          return { ok: true }
        }
        if (action === 'save_tiers') {
          const normalized = normalizeOfficialTiers(input?.tiers)
          if (!normalized) {
            return {
              ok: false,
              status: 400,
              error: 'Daftar gelombang harga harus tepat 5 gelombang resmi (Early Bird I, Early Bird II, Presales, Normal, Gelombang Tambahan).',
            }
          }
          await sbRest('event_settings', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({ id: 1, tiers: normalized, updated_at: new Date().toISOString() }),
          })
          invalidatePublicStateCache()
          return { ok: true }
        }
        if (action === 'set_sales_mode') {
          const mode = ['coming_soon', 'auto', 'open', 'closed'].includes(input?.salesMode)
            ? input.salesMode
            : 'auto'
          await sbRest('event_settings', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({ id: 1, sales_mode: mode, updated_at: new Date().toISOString() }),
          })
          invalidatePublicStateCache()
          return { ok: true }
        }
        return { ok: false, status: 400, error: 'Aksi konfigurasi tidak dikenali.' }
      }

      return withMutex(() => {
        if (action === 'update_quota') {
          const cat = mem.categories.find((c) => c.id === input?.categoryId)
          if (cat) cat.quota = Math.max(0, Math.round(Number(input?.quota) || 0))
          return { ok: true }
        }
        if (action === 'update_category_schedule') {
          const cat = mem.categories.find((c) => c.id === input?.categoryId)
          if (!cat) return { ok: false, status: 404, error: 'Kategori tidak ditemukan.' }
          cat.salesMode = ['auto', 'manual_open', 'manual_closed'].includes(input?.salesMode)
            ? input.salesMode
            : 'auto'
          cat.openAt = cleanText(String(input?.openAt ?? ''), 32)
          cat.closeAt = cleanText(String(input?.closeAt ?? ''), 32)
          return { ok: true }
        }
        if (action === 'save_tiers') {
          const normalized = normalizeOfficialTiers(input?.tiers)
          if (!normalized) {
            return {
              ok: false,
              status: 400,
              error: 'Daftar gelombang harga harus tepat 5 gelombang resmi (Early Bird I, Early Bird II, Presales, Normal, Gelombang Tambahan).',
            }
          }
          mem.tiers = normalized
          return { ok: true }
        }
        if (action === 'set_sales_mode') {
          mem.salesMode = ['coming_soon', 'auto', 'open', 'closed'].includes(input?.salesMode)
            ? input.salesMode
            : 'auto'
          return { ok: true }
        }
        if (action === 'reset_demo') {
          mem.salesMode = 'auto'
          mem.tiers = structuredClone(DEFAULT_SERVER_TIERS)
          mem.categories = structuredClone(DEFAULT_SERVER_CATEGORIES)
          mem.orders = []
          mem.proofs.clear()
          mem.waitlist = []
          return { ok: true }
        }
        return { ok: false, status: 400, error: 'Aksi konfigurasi tidak dikenali.' }
      })
    },
  }
}

let sharedLocalStore = null
let sharedEnvSignature = ''

export function getSharedTicketStore(env = {}) {
  const sig = crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        env.SUPABASE_URL ?? '',
        env.SUPABASE_SERVICE_ROLE_KEY ?? '',
        env.PAYMENT_MANDIRI_ACCOUNT_NUMBER ?? '',
        env.PAYMENT_MANDIRI_ACCOUNT_HOLDER ?? '',
        env.PAYMENT_QRIS_IMAGE_URL ?? '',
        env.PAYMENT_HOLD_MINUTES ?? '',
        env.SMTP_HOST ?? '',
        env.SMTP_USER ?? '',
        env.RESEND_API_KEY ?? '',
        env.ADMIN_SESSION_SECRET ?? '',
      ]),
    )
    .digest('hex')
  if (!sharedLocalStore || sharedEnvSignature !== sig) {
    sharedLocalStore = createTicketStore(env)
    sharedEnvSignature = sig
  }
  return sharedLocalStore
}
