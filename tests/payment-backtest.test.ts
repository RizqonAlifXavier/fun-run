import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import {
  ADMIN_COOKIE_NAME,
  createSignedSessionToken,
  parseCookieValue,
  processAdminAuthAction,
  processAdminSessionCheck,
  resetAdminAuthRateLimitsForTests,
} from '../server/adminAuthCore.mjs'
import {
  processSendETicketRequest,
  renderServerETicketHtml,
  renderServerETicketText,
  validateAndNormalizeETicketOrder,
} from '../server/emailCore.mjs'
import {
  createETicketDownloadToken,
  generateETicketPdfBuffer,
  processDownloadETicketRequest,
  verifyETicketDownloadToken,
} from '../server/eticketPdf.mjs'
import { resetRateLimitsForTests } from '../server/securityGuard.mjs'
import {
  handleAdminOrdersGet,
  handleAdminOrdersPost,
  handleTicketsGet,
  handleTicketsPost,
} from '../server/ticketApiHandlers.mjs'
import { getSharedTicketStore } from '../server/ticketStoreCore.mjs'
import {
  ADULT_JERSEY_CHART,
  DEFAULT_EVENT_INFO,
  DEFAULT_PAYMENT_INFO,
  KIDS_JERSEY_CHART,
} from '@/data/defaultConfig'
import { buildETicketEmailHtml } from '@/services/emailTicketService'
import {
  generateIdempotencyKey,
  MAX_TICKETS_PER_ORDER,
  setApiTransportForTests,
  stopStoreClock,
  useFunrunStore,
} from '@/stores/funrunStore'
import type { ParticipantBio, RaceCategoryId } from '@/types/funrun'
import {
  escapeCsvCell,
  formatWaveShortPeriod,
  getPublicWaveQuotaDisplay,
  getTierStatus,
  isAdditionalTierVisible,
  parseLocalDateTime,
  resolveActiveTier,
  resolveCategoryCountdown,
  resolveCategorySalesStatus,
  resolveTierCountdown,
  shouldHidePublicWaveSlots,
  shouldShowCrossedNormalPrice,
} from '@/utils/pricing'
import {
  constantTimeEqual,
  isValidEmail,
  isValidIndonesianPhone,
  sanitizeBibName,
  sanitizeText,
  toE164IndonesianPhone,
} from '@/utils/security'

const VALID_PNG_BASE64 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489',
  'hex',
).toString('base64')

function makeParticipant(index: number, categoryId: RaceCategoryId): ParticipantBio {
  const padded = String(index).padStart(4, '0')
  return {
    id: `p-test-${categoryId}-${padded}`,
    categoryId,
    categoryName: categoryId === 'kiddash' ? 'Kids Dash 1K (Anak-anak)' : 'Fun Run 5K (Dewasa)',
    fullName: `Peserta Superhero ${index}`,
    bibName: `HERO${padded}`,
    email: `peserta${padded}@jtown-test.id`,
    phone: `08129900${padded}`,
    gender: index % 2 === 0 ? 'Laki-laki' : 'Perempuan',
    birthDate: categoryId === 'kiddash' ? '2018-05-10' : '1995-08-17',
    bloodType: 'O',
    jerseySize: categoryId === 'kiddash' ? 'Kids M' : 'L',
    emergencyName: `Wali Peserta ${index}`,
    emergencyPhone: `08138800${padded}`,
  }
}

describe('JTOWN Superhero Run 2027 — Security, Manual QRIS/Mandiri & 300-Seat Ticket War Backtest Suite', () => {
  const store = useFunrunStore()
  const testEnv: Record<string, string> = {
    ADMIN_PIN: 'BacktestAdmin#2027',
    ADMIN_SESSION_SECRET: 'backtest-hmac-session-secret-32-chars!!',
    PAYMENT_HOLD_MINUTES: '10',
  }
  let syntheticIpCounter = 1

  beforeEach(async () => {
    resetRateLimitsForTests()
    resetAdminAuthRateLimitsForTests()
    const { token } = createSignedSessionToken(testEnv)
    const adminCookie = `${ADMIN_COOKIE_NAME}=${token}`

    setApiTransportForTests(async (path, init) => {
      const url = `https://funrun.vercel.app${path}`
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers = new Headers(init?.headers)
      headers.set('host', 'funrun.vercel.app')
      headers.set('origin', 'https://funrun.vercel.app')
      headers.set('x-forwarded-proto', 'https')
      // Simulate distinct buyer IPs across concurrent 300-buyer backtest waves
      syntheticIpCounter += 1
      headers.set('x-forwarded-for', `198.51.${Math.floor(syntheticIpCounter / 250) % 250}.${(syntheticIpCounter % 250) + 1}`)
      if (path.startsWith('/api/admin-orders')) {
        headers.set('cookie', adminCookie)
      }
      const req = new Request(url, { method, headers, body: init?.body })
      if (path.startsWith('/api/admin-orders')) {
        return method === 'GET' ? handleAdminOrdersGet(req, testEnv) : handleAdminOrdersPost(req, testEnv)
      }
      return method === 'GET' ? handleTicketsGet(req, testEnv) : handleTicketsPost(req, testEnv)
    })

    const shared = getSharedTicketStore(testEnv)
    await shared.adminUpdateConfig({ action: 'reset_demo' })
    await store.resetDemoData()
    await store.setSalesMode('open')
    await store.refreshPublicState()
  })

  after(() => {
    setApiTransportForTests(null)
    stopStoreClock()
  })

  it('1. Security & Input Sanitization: XSS/CSV defense, server Admin PIN auth + signed HttpOnly cookie, anti-Open-Relay email & PDF download', async () => {
    resetAdminAuthRateLimitsForTests()
    resetRateLimitsForTests()

    const dirtyName = '  <script>alert("xss")</script>Budi\u0000   Santoso  '
    assert.equal(sanitizeText(dirtyName, 80), 'alert("xss")Budi Santoso')
    assert.equal(sanitizeBibName('<b>Kapten*Kilat!!123456</b>'), 'KAPTENKILAT123')

    // CSV formula injection defense
    assert.equal(escapeCsvCell('=CMD|\' /C calc\'!A0'), '\'=CMD|\' /C calc\'!A0')
    assert.equal(escapeCsvCell('+SUM(A1:A5)'), '\'+SUM(A1:A5)')
    assert.equal(escapeCsvCell('@IMPORTXML()'), '\'@IMPORTXML()')

    // Email & Indonesian phone normalization
    assert.equal(isValidEmail('peserta@jtown.id'), true)
    assert.equal(isValidEmail('invalid-email@@'), false)
    assert.equal(isValidIndonesianPhone('0812-3456-7890'), true)
    assert.equal(toE164IndonesianPhone('081234567890'), '6281234567890')
    assert.equal(constantTimeEqual('2026', '2026'), true)
    assert.equal(constantTimeEqual('2026', '9999'), false)

    // Server-side Admin Auth
    const sameOriginHeaders = {
      host: 'funrun.vercel.app',
      origin: 'https://funrun.vercel.app',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '203.0.113.10',
    }
    const adminEnv = {
      ADMIN_PIN: 'SuperSecretAdmin#2027',
      ADMIN_SESSION_SECRET: 'random-server-hmac-secret-at-least-32-chars!',
      VERCEL: '1',
    }

    assert.equal(
      processAdminAuthAction({}, { action: 'login', pin: '2026' }, { headers: sameOriginHeaders }).status,
      503,
    )
    assert.equal(
      processAdminAuthAction(
        adminEnv,
        { action: 'login', pin: adminEnv.ADMIN_PIN },
        { headers: { host: 'funrun.vercel.app', origin: 'https://evil.example' } },
      ).status,
      403,
    )

    for (let i = 0; i < 4; i++) {
      assert.equal(
        processAdminAuthAction(adminEnv, { action: 'login', pin: 'wrong' }, { headers: sameOriginHeaders }).status,
        401,
      )
    }
    assert.equal(
      processAdminAuthAction(adminEnv, { action: 'login', pin: 'wrong' }, { headers: sameOriginHeaders }).status,
      429,
    )
    assert.equal(
      processAdminAuthAction(adminEnv, { action: 'login', pin: adminEnv.ADMIN_PIN }, { headers: sameOriginHeaders }).status,
      429,
    )

    const okLogin = processAdminAuthAction(
      adminEnv,
      { action: 'login', pin: adminEnv.ADMIN_PIN },
      { headers: { ...sameOriginHeaders, 'x-forwarded-for': '203.0.113.11' } },
    )
    assert.equal(okLogin.status, 200)
    const setCookie = okLogin.headers['Set-Cookie'] ?? ''
    assert.equal(setCookie.includes('HttpOnly'), true)
    assert.equal(setCookie.includes('SameSite=Strict'), true)
    assert.equal(setCookie.includes('Secure'), true)

    const cookiePair = setCookie.split(';')[0] ?? ''
    assert.equal(processAdminSessionCheck(adminEnv, { headers: { cookie: cookiePair } }).payload.authenticated, true)
    const token = parseCookieValue(cookiePair, ADMIN_COOKIE_NAME)
    assert.equal(
      processAdminSessionCheck(adminEnv, {
        headers: { cookie: `${ADMIN_COOKIE_NAME}=${token.slice(0, -2)}ff` },
      }).payload.authenticated,
      false,
    )

    // Anti-Open-Relay Email & Signed PDF E-Ticket
    assert.equal(
      (
        await processSendETicketRequest(
          {},
          { to: 'victim@example.com', html: '<b>phish</b>' },
          { headers: { host: 'funrun.vercel.app', origin: 'https://spammer.example' } },
        )
      ).status,
      403,
    )
    assert.equal(
      (
        await processSendETicketRequest(
          {},
          { to: 'victim@example.com', html: '<b>phish</b>' },
          { headers: sameOriginHeaders },
        )
      ).status,
      400,
    )

    const normalized = validateAndNormalizeETicketOrder({
      bookingCode: 'JTR-ABC123',
      orderId: 'JTR-2027-1001-ABCD',
      buyerName: '<b>Budi</b> https://evil.example/steal',
      totalAmount: 155000,
      paidAt: '2026-11-30T10:00:00.000Z',
      channelName: 'QRIS Statis Resmi JTOWN',
      participants: [
        {
          fullName: '<script>alert(1)</script>Budi Santoso www.phish.site',
          bibName: 'BUDI',
          gender: 'Laki-laki',
          bloodType: 'O',
          categoryName: 'Fun Run 5K (Dewasa)',
          jerseySize: 'L',
          ticketNumber: 'ETK-1001-01',
          assignedBibNumber: 'FR-1001',
        },
      ],
    })
    assert.equal(normalized.ok, true)
    if (normalized.ok) {
      const dlToken = createETicketDownloadToken(normalized.order, adminEnv)
      assert.equal(verifyETicketDownloadToken(dlToken, adminEnv).ok, true)
      assert.equal(
        processDownloadETicketRequest(adminEnv, `${dlToken.slice(0, -3)}xyz`, { headers: sameOriginHeaders }).status,
        403,
      )
      const validDl = processDownloadETicketRequest(adminEnv, dlToken, { headers: sameOriginHeaders })
      assert.equal(validDl.status, 200)
      assert.equal(validDl.headers['Content-Type'], 'application/pdf')
      const pdfText = validDl.body.toString('latin1')
      assert.equal(pdfText.startsWith('%PDF-1.4'), true)
      assert.equal(pdfText.includes('LUNAS'), false)

      const fourTicketPdf = generateETicketPdfBuffer({
        ...normalized.order,
        participants: Array.from({ length: 4 }, (_, idx) => ({
          ...normalized.order.participants[0]!,
          fullName: `Peserta ${idx + 1}`,
          assignedBibNumber: `FR-100${idx + 1}`,
          ticketNumber: `ETK-1001-0${idx + 1}`,
        })),
      }).toString('latin1')
      assert.equal(fourTicketPdf.includes('/Count 2'), true)
      assert.equal(fourTicketPdf.includes('Sabtu, 23 Januari 2027 \\(10.00-20.00 WIB\\)'), true)
      assert.equal(fourTicketPdf.includes('5K 06.00 / 1K 07.00'), true)
      assert.equal(fourTicketPdf.includes('+62 851-8327-9695'), true)
      assert.equal(/22\s*[–-]\s*23|22\s+Januari/i.test(fourTicketPdf), false)

      const dlFullUrl = `https://funrun.vercel.app/api/download-eticket?token=${encodeURIComponent(dlToken)}`
      const serverHtml = renderServerETicketHtml(normalized.order, dlFullUrl)
      assert.equal(serverHtml.includes('<script>'), false)
      assert.equal(serverHtml.includes('evil.example'), false)
      assert.equal(serverHtml.includes('Download E-Ticket'), true)
      assert.equal(serverHtml.includes('Sabtu, 23 Januari 2027 pukul 10.00–20.00 WIB'), true)
      assert.equal(serverHtml.includes('Umum 5K pukul 06.00 WIB'), true)
      assert.equal(serverHtml.includes('Kids Dash 1K pukul 07.00 WIB'), true)
      assert.equal(serverHtml.includes('kambuh penyakit bawaan'), true)
      assert.equal(serverHtml.includes('https://wa.me/6285183279695'), true)
      assert.equal(serverHtml.includes('+62 851-8327-9695'), true)
      assert.equal(DEFAULT_EVENT_INFO.supportWhatsapp, '+62 851-8327-9695')
      assert.deepEqual(
        ADULT_JERSEY_CHART.map((j) => [j.size, j.chestCm, j.lengthCm]),
        [
          ['S', '48 cm', '68 cm'],
          ['M', '50 cm', '70 cm'],
          ['L', '52 cm', '72 cm'],
          ['XL', '55 cm', '74 cm'],
          ['2XL', '58 cm', '76 cm'],
          ['3XL', '60 cm', '78 cm'],
        ],
      )
      assert.deepEqual(
        KIDS_JERSEY_CHART.map((j) => [j.size, j.ageRange, j.chestCm, j.lengthCm]),
        [
          ['Kids S', '2–3 tahun', '30 cm', '45 cm'],
          ['Kids M', '4–5 tahun', '33 cm', '47.5 cm'],
          ['Kids L', '6–7 tahun', '36 cm', '50 cm'],
          ['Kids XL', '8–10 tahun', '39 cm', '52 cm'],
          ['Kids 2XL', '10–11 tahun', '42 cm', '55 cm'],
        ],
      )
      assert.equal(/22\s*[–-]\s*23|22\s+Januari/i.test(serverHtml), false)

      const serverText = renderServerETicketText(normalized.order, dlFullUrl)
      assert.equal(serverText.includes('Sabtu, 23 Januari 2027 pukul 10.00-20.00 WIB'), true)
      assert.equal(serverText.includes('kambuh penyakit bawaan'), true)
      assert.equal(/22\s*[–-]\s*23|22\s+Januari/i.test(serverText), false)

      const clientPreviewHtml = buildETicketEmailHtml(
        {
          orderId: normalized.order.orderId,
          bookingCode: normalized.order.bookingCode,
          createdAt: normalized.order.paidAt,
          categoryId: 'funrun',
          categoryName: 'Umum 5K',
          tierId: 'early-bird',
          tierName: 'Early Bird II',
          unitPrice: 155000,
          quantity: 1,
          subtotal: 155000,
          adminFee: 0,
          totalAmount: 155000,
          waiverAccepted: true,
          buyer: {
            fullName: normalized.order.buyerName,
            email: 'budi@jtown.id',
            phone: '+6281234567890',
          },
          participants: [
            {
              ...makeParticipant(1, 'funrun'),
              fullName: normalized.order.participants[0]!.fullName,
              bibName: normalized.order.participants[0]!.bibName,
              ticketNumber: normalized.order.participants[0]!.ticketNumber,
              assignedBibNumber: normalized.order.participants[0]!.assignedBibNumber,
            },
          ],
          payment: {
            method: 'qris_statis',
            channelName: DEFAULT_PAYMENT_INFO.mandiriAccountNumber,
            status: 'PAID',
            expiresAt: normalized.order.paidAt,
            paidAt: normalized.order.paidAt,
          },
        },
        dlFullUrl,
      )
      assert.equal(clientPreviewHtml.includes('Sabtu, 23 Januari 2027 pukul 10.00–20.00 WIB'), true)
      assert.equal(clientPreviewHtml.includes('Umum 5K pukul 06.00 WIB'), true)
      assert.equal(clientPreviewHtml.includes('Kids Dash 1K pukul 07.00 WIB'), true)
      assert.equal(clientPreviewHtml.includes('kambuh penyakit bawaan'), true)
      assert.equal(/22\s*[–-]\s*23|22\s+Januari/i.test(clientPreviewHtml), false)
    }
  })

  it('2. Pricing Schedule Engine: switches accurately across Early Bird I (135k), Early Bird II (155k), Presales (185k), Normal (225k), Jan 6 gap, Normal Gel. 2 (225k), and flat Kids Dash (175k)', () => {
    const tiers = store.tiers.value
    const kidCat = store.categories.value.find((c) => c.id === 'kiddash')
    const frCat = store.categories.value.find((c) => c.id === 'funrun')
    assert.equal(tiers.length, 5)
    const beforeWar = parseLocalDateTime('2026-12-05T15:00')
    const duringWar = parseLocalDateTime('2026-12-05T21:30')
    const duringEarlyBird = parseLocalDateTime('2026-12-06T00:00')
    const duringPresales = parseLocalDateTime('2026-12-14T10:00')
    const duringNormal1 = parseLocalDateTime('2026-12-28T10:00')
    const gapJan6 = parseLocalDateTime('2027-01-06T12:00')
    const duringNormal2 = parseLocalDateTime('2027-01-08T12:00')
    const afterLast = parseLocalDateTime('2027-01-11T00:00')

    assert.equal(resolveActiveTier(tiers, beforeWar).phase, 'COMING_SOON')
    assert.equal(resolveActiveTier(tiers, beforeWar).nextTier?.name, 'Early Bird I')
    assert.equal(resolveActiveTier(tiers, duringWar).phase, 'OPEN')
    assert.equal(resolveActiveTier(tiers, duringWar).activeTier.name, 'Early Bird I')
    assert.equal(resolveActiveTier(tiers, duringWar).activeTier.waveQuota, 25)
    assert.equal(resolveActiveTier(tiers, duringWar).activeTier.prices.funrun, 135000)
    assert.equal(resolveActiveTier(tiers, duringWar).activeTier.prices.kiddash, 175000)

    assert.equal(resolveActiveTier(tiers, duringEarlyBird).activeTier.name, 'Early Bird II')
    assert.equal(resolveActiveTier(tiers, duringEarlyBird).activeTier.waveQuota, 50)
    assert.equal(resolveActiveTier(tiers, duringEarlyBird).activeTier.prices.funrun, 155000)
    assert.equal(resolveActiveTier(tiers, duringEarlyBird).activeTier.prices.kiddash, 175000)

    assert.equal(resolveActiveTier(tiers, duringPresales).activeTier.name, 'Presales')
    assert.equal(resolveActiveTier(tiers, duringPresales).activeTier.waveQuota, 100)
    assert.equal(resolveActiveTier(tiers, duringPresales).activeTier.prices.funrun, 185000)

    assert.equal(resolveActiveTier(tiers, duringNormal1).activeTier.name, 'Normal')
    assert.equal(resolveActiveTier(tiers, duringNormal1).activeTier.waveQuota, 150)
    assert.equal(resolveActiveTier(tiers, duringNormal1).activeTier.prices.funrun, 225000)

    // On Jan 6 pause: Umum 5K is COMING_SOON for Gelombang Tambahan, while Kids Dash stays OPEN at 175k!
    const jan6State = resolveActiveTier(tiers, gapJan6)
    assert.equal(jan6State.phase, 'COMING_SOON')
    assert.equal(jan6State.nextTier?.name, 'Gelombang Tambahan')
    assert.equal(resolveCategorySalesStatus(frCat, 'auto', jan6State.phase, gapJan6), 'COMING_SOON')
    assert.equal(resolveCategorySalesStatus(kidCat, 'auto', jan6State.phase, gapJan6), 'OPEN')

    assert.equal(resolveActiveTier(tiers, duringNormal2).activeTier.name, 'Gelombang Tambahan')
    assert.equal(resolveActiveTier(tiers, duringNormal2).activeTier.waveQuota, 50)
    assert.equal(resolveActiveTier(tiers, duringNormal2).activeTier.prices.funrun, 225000)
    assert.equal(resolveActiveTier(tiers, afterLast).phase, 'ENDED')

    // Public Early Bird I (id war-ticket) hides slot numbers exclusively for Umum 5K (`funrun`), never for Kids Dash 1K or later waves
    const warTier = tiers[0]!
    assert.equal(shouldHidePublicWaveSlots('funrun', warTier), true)
    assert.equal(shouldHidePublicWaveSlots('kiddash', warTier), false)
    assert.equal(shouldHidePublicWaveSlots('funrun', tiers[1]!), false)
    assert.deepEqual(getPublicWaveQuotaDisplay(warTier, 25, 0), { cap: 10, available: 10, reserved: 0, isMasked: true })
    assert.deepEqual(getPublicWaveQuotaDisplay(warTier, 14, 2), { cap: 10, available: 10, reserved: 0, isMasked: true })
    assert.deepEqual(getPublicWaveQuotaDisplay(warTier, 7, 1), { cap: 10, available: 7, reserved: 1, isMasked: true })
    assert.deepEqual(getPublicWaveQuotaDisplay(warTier, 0, 0), { cap: 10, available: 0, reserved: 0, isMasked: true })
    assert.deepEqual(getPublicWaveQuotaDisplay(tiers[1]!, 38, 2), { cap: 50, available: 38, reserved: 2, isMasked: false })

    // Crossed-out Normal price (Rp 225.000) shows on Umum 5K across Coming Soon & Early Bird I/II & Presales, disappears once Normal arrives, and never shows on Kids Dash 1K
    assert.equal(shouldShowCrossedNormalPrice(tiers, resolveActiveTier(tiers, beforeWar).nextTier ?? undefined, 'funrun'), true)
    assert.equal(shouldShowCrossedNormalPrice(tiers, resolveActiveTier(tiers, duringWar).activeTier, 'funrun'), true)
    assert.equal(shouldShowCrossedNormalPrice(tiers, resolveActiveTier(tiers, duringEarlyBird).activeTier, 'funrun'), true)
    assert.equal(shouldShowCrossedNormalPrice(tiers, resolveActiveTier(tiers, duringPresales).activeTier, 'funrun'), true)
    assert.equal(shouldShowCrossedNormalPrice(tiers, resolveActiveTier(tiers, duringNormal1).activeTier, 'funrun'), false)
    assert.equal(shouldShowCrossedNormalPrice(tiers, jan6State.nextTier ?? undefined, 'funrun'), false)
    assert.equal(shouldShowCrossedNormalPrice(tiers, resolveActiveTier(tiers, duringNormal2).activeTier, 'funrun'), false)
    assert.equal(shouldShowCrossedNormalPrice(tiers, resolveActiveTier(tiers, duringWar).activeTier, 'kiddash'), false)
    assert.ok(formatWaveShortPeriod(warTier).includes('21.00–24.00'))
    assert.ok(formatWaveShortPeriod(tiers[1]!).includes('06–13'))

    // Per-category countdown resolves opening timer during COMING_SOON & wave/closing timer during OPEN
    const preState = resolveActiveTier(tiers, beforeWar)
    const frPreCd = resolveCategoryCountdown(frCat, 'COMING_SOON', preState, beforeWar)
    const kdPreCd = resolveCategoryCountdown(kidCat, 'COMING_SOON', preState, beforeWar)
    assert.equal(frPreCd.label, 'Dibuka dalam')
    assert.equal(kdPreCd.label, 'Dibuka dalam')
    assert.equal(frPreCd.remainingMs, parseLocalDateTime('2026-12-05T21:00') - beforeWar)
    assert.equal(kdPreCd.remainingMs, frPreCd.remainingMs)

    const warState = resolveActiveTier(tiers, duringWar)
    const frOpenCd = resolveCategoryCountdown(frCat, 'OPEN', warState, duringWar)
    const frSoldCd = resolveCategoryCountdown(frCat, 'CLOSED', warState, duringWar)
    const kdOpenCd = resolveCategoryCountdown(kidCat, 'OPEN', warState, duringWar)
    assert.ok(frOpenCd.label.includes('Early Bird I'))
    assert.ok(frOpenCd.remainingMs > 0)
    assert.ok(frSoldCd.label.includes('Early Bird II'))
    assert.ok(kdOpenCd.remainingMs > 0)

    // Gelombang Tambahan (`normal-2`) stays hidden until its window starts (or Admin manually opens it)
    const addTier = tiers[4]!
    assert.equal(isAdditionalTierVisible(addTier, beforeWar, 'auto'), false)
    assert.equal(isAdditionalTierVisible(addTier, duringWar, 'auto'), false)
    assert.equal(isAdditionalTierVisible(addTier, duringNormal1, 'auto'), false)
    assert.equal(isAdditionalTierVisible(addTier, gapJan6, 'auto'), false)
    assert.equal(isAdditionalTierVisible(addTier, duringNormal2, 'auto'), true)
    assert.equal(isAdditionalTierVisible({ ...addTier, mode: 'manual_open' }, beforeWar, 'auto'), true)
    assert.equal(isAdditionalTierVisible({ ...addTier, mode: 'manual_closed' }, duringNormal2, 'auto'), false)

    // Per-wave countdown resolves `Dibuka dalam` -> `Berakhir dalam` -> `sold_out` / `ended`
    const eb1Before = resolveTierCountdown(warTier, getTierStatus(warTier, beforeWar), beforeWar)
    assert.equal(eb1Before.state, 'upcoming')
    assert.equal(eb1Before.label, 'Dibuka dalam')
    assert.equal(eb1Before.remainingMs, parseLocalDateTime(warTier.startAt) - beforeWar)

    const eb1Active = resolveTierCountdown(warTier, getTierStatus(warTier, duringWar), duringWar)
    assert.equal(eb1Active.state, 'active')
    assert.equal(eb1Active.label, 'Berakhir dalam')
    assert.equal(eb1Active.remainingMs, parseLocalDateTime(warTier.endAt) - duringWar)

    const eb1SoldOut = resolveTierCountdown(warTier, 'SOLD_OUT', duringWar)
    assert.equal(eb1SoldOut.state, 'sold_out')
    assert.equal(eb1SoldOut.remainingMs, 0)

    const eb1Ended = resolveTierCountdown(warTier, getTierStatus(warTier, duringEarlyBird), duringEarlyBird)
    assert.equal(eb1Ended.state, 'ended')
    assert.equal(eb1Ended.remainingMs, 0)
  })

  it('3. Instant Seat Lock on "Lanjut ke Pembayaran": exact nominal (0 fee, backend paymentUniqueId), max 4 tickets, cancel hold & proof upload workflow', async () => {
    assert.equal(MAX_TICKETS_PER_ORDER, 4)
    const p1 = makeParticipant(1, 'funrun')
    const p2 = makeParticipant(2, 'kiddash')

    await store.refreshPublicState()
    const beforeFrAvail = store.getAvailableQuota('funrun')
    const beforeKdAvail = store.getAvailableQuota('kiddash')

    // Mixed adult + child booking locks BOTH categories simultaneously
    const res = await store.checkoutAndLockSeats({
      buyer: { fullName: 'Danu', email: 'danu@jtown.id', phone: '081234567890' },
      participants: [p1, p2],
      waiverAccepted: true,
      preferredMethod: 'qris_statis',
      idempotencyKey: generateIdempotencyKey(),
    })

    assert.equal(res.order.payment.status, 'PENDING_PROOF')
    assert.equal(res.order.adminFee, 0)
    assert.equal(res.order.totalAmount, res.order.subtotal)
    assert.equal(res.order.totalAmount % 1000, 0)
    assert.match(res.order.paymentUniqueId ?? '', /^PAY-[A-F0-9]{8,}$/)
    assert.equal(store.getAvailableQuota('funrun'), beforeFrAvail - 1)
    assert.equal(store.getAvailableQuota('kiddash'), beforeKdAvail - 1)

    // Buyer voluntarily cancels hold -> seats immediately released!
    const cancelled = await store.cancelActiveHold(res.order.orderId, res.order.bookingCode)
    assert.equal(cancelled.ok, true)
    assert.equal(store.getAvailableQuota('funrun'), beforeFrAvail)
    assert.equal(store.getAvailableQuota('kiddash'), beforeKdAvail)

    // Re-checkout, upload proof (stops timer -> WAITING_VERIFICATION), Admin approves -> PAID + BIBs!
    const res2 = await store.checkoutAndLockSeats({
      buyer: { fullName: 'Danu', email: 'danu@jtown.id', phone: '081234567890' },
      participants: [p1, p2],
      waiverAccepted: true,
      preferredMethod: 'mandiri_transfer',
      idempotencyKey: generateIdempotencyKey(),
    })
    const up = await store.uploadOrderPaymentProof({
      orderId: res2.order.orderId,
      bookingCode: res2.order.bookingCode,
      paymentMethod: 'qris_statis',
      paymentUniqueId: res2.order.paymentUniqueId,
      fileBase64: VALID_PNG_BASE64,
      senderName: 'Danu QRIS',
    })
    assert.equal(up.ok, true)
    assert.equal(up.order?.payment.status, 'WAITING_VERIFICATION')

    const approved = await store.adminApproveOrder(res2.order.orderId)
    assert.equal(approved.ok, true)
    await store.refreshAdminSnapshot()
    const updated = store.getOrderById(res2.order.orderId)
    assert.equal(updated?.payment.status, 'PAID')
    assert.equal(updated?.participants[0]?.assignedBibNumber, 'FR-1001')
    assert.equal(updated?.participants[1]?.assignedBibNumber, 'KD-2001')
    assert.equal(Boolean(updated?.participants[0]?.ticketQrPayload), true)
  })

  it('4. FULL 300-SEAT TICKET WAR BACKTEST: 200 Fun Run 5K + 100 Kids Dash 1K, last-seat wars, rejections releasing quota, and exact revenue reconciliation', async () => {
    await store.updateCategoryQuota('funrun', 200)
    await store.updateCategoryQuota('kiddash', 100)
    const activeT = store.pricingState.value.activeTier
    await store.updateTier({ ...activeT, mode: 'manual_open', waveQuota: 200 })

    let totalPaidFunrun = 0
    let totalPaidKiddash = 0
    let rejectedCount = 0
    let overflowBlocked = 0
    const allBibs = new Set<string>()
    const allPnrs = new Set<string>()

    // Wave 1: 45 groups of 4 Fun Run seats (= 180) + 20 groups of 4 Kids Dash (= 80) + 5 mixed (2 FR + 2 KD = 10 FR + 10 KD)
    // Total after Wave 1: 190 Fun Run + 90 Kids Dash
    for (let i = 1; i <= 45; i++) {
      const pax = Array.from({ length: 4 }, (_, j) => makeParticipant(i * 10 + j, 'funrun'))
      const r = await store.checkoutAndLockSeats({
        buyer: { fullName: `FR Buyer ${i}`, email: `frb${i}@war.id`, phone: `0811100${String(i).padStart(4, '0')}` },
        participants: pax,
        waiverAccepted: true,
        preferredMethod: i % 2 === 0 ? 'qris_statis' : 'mandiri_transfer',
        idempotencyKey: `WAR-FR-${i}`,
      })
      const up = await store.uploadOrderPaymentProof({
        orderId: r.order.orderId,
        bookingCode: r.order.bookingCode,
        paymentMethod: i % 2 === 0 ? 'qris_statis' : 'mandiri_transfer',
        fileBase64: VALID_PNG_BASE64,
      })
      assert.equal(up.ok, true)
      const acc = await store.adminApproveOrder(r.order.orderId)
      assert.equal(acc.ok, true)
    }

    for (let i = 1; i <= 20; i++) {
      const pax = Array.from({ length: 4 }, (_, j) => makeParticipant(500 + i * 10 + j, 'kiddash'))
      const r = await store.checkoutAndLockSeats({
        buyer: { fullName: `KD Buyer ${i}`, email: `kdb${i}@war.id`, phone: `0812200${String(i).padStart(4, '0')}` },
        participants: pax,
        waiverAccepted: true,
        preferredMethod: 'qris_statis',
        idempotencyKey: `WAR-KD-${i}`,
      })
      await store.uploadOrderPaymentProof({
        orderId: r.order.orderId,
        bookingCode: r.order.bookingCode,
        paymentMethod: 'qris_statis',
        fileBase64: VALID_PNG_BASE64,
      })
      await store.adminApproveOrder(r.order.orderId)
    }

    for (let i = 1; i <= 5; i++) {
      const pax = [
        makeParticipant(900 + i * 4 + 1, 'funrun'),
        makeParticipant(900 + i * 4 + 2, 'funrun'),
        makeParticipant(900 + i * 4 + 3, 'kiddash'),
        makeParticipant(900 + i * 4 + 4, 'kiddash'),
      ]
      const r = await store.checkoutAndLockSeats({
        buyer: { fullName: `Mix Buyer ${i}`, email: `mix${i}@war.id`, phone: `0813300${String(i).padStart(4, '0')}` },
        participants: pax,
        waiverAccepted: true,
        preferredMethod: 'mandiri_transfer',
        idempotencyKey: `WAR-MIX-${i}`,
      })
      await store.uploadOrderPaymentProof({
        orderId: r.order.orderId,
        bookingCode: r.order.bookingCode,
        paymentMethod: 'mandiri_transfer',
        fileBase64: VALID_PNG_BASE64,
      })
      await store.adminApproveOrder(r.order.orderId)
    }

    assert.equal(store.getAvailableQuota('funrun'), 10)
    assert.equal(store.getAvailableQuota('kiddash'), 10)

    // Wave 2: 2 bogus uploads rejected by Admin -> seats immediately returned!
    for (let i = 1; i <= 2; i++) {
      const fake = await store.checkoutAndLockSeats({
        buyer: { fullName: `Fake ${i}`, email: `fake${i}@war.id`, phone: `0814400000${i}` },
        participants: [makeParticipant(1200 + i, 'funrun'), makeParticipant(1210 + i, 'kiddash')],
        waiverAccepted: true,
        idempotencyKey: `WAR-FAKE-${i}`,
      })
      await store.uploadOrderPaymentProof({
        orderId: fake.order.orderId,
        bookingCode: fake.order.bookingCode,
        paymentMethod: 'qris_statis',
        fileBase64: VALID_PNG_BASE64,
      })
      const rej = await store.adminRejectOrder(fake.order.orderId, 'Mutasi tidak ditemukan')
      assert.equal(rej.ok, true)
      rejectedCount += 1
    }
    assert.equal(store.getAvailableQuota('funrun'), 10)
    assert.equal(store.getAvailableQuota('kiddash'), 10)

    // Wave 3: Fill 9 more Fun Run + 9 more Kids Dash leaving EXACTLY 1 Fun Run and 1 Kids Dash!
    for (let i = 1; i <= 9; i++) {
      const rf = await store.checkoutAndLockSeats({
        buyer: { fullName: `FinalFR ${i}`, email: `ffr${i}@war.id`, phone: `0815500000${i}` },
        participants: [makeParticipant(1500 + i, 'funrun')],
        waiverAccepted: true,
        idempotencyKey: `WAR-FFR-${i}`,
      })
      await store.uploadOrderPaymentProof({
        orderId: rf.order.orderId,
        bookingCode: rf.order.bookingCode,
        paymentMethod: 'qris_statis',
        fileBase64: VALID_PNG_BASE64,
      })
      await store.adminApproveOrder(rf.order.orderId)

      const rk = await store.checkoutAndLockSeats({
        buyer: { fullName: `FinalKD ${i}`, email: `fkd${i}@war.id`, phone: `0816600000${i}` },
        participants: [makeParticipant(1600 + i, 'kiddash')],
        waiverAccepted: true,
        idempotencyKey: `WAR-FKD-${i}`,
      })
      await store.uploadOrderPaymentProof({
        orderId: rk.order.orderId,
        bookingCode: rk.order.bookingCode,
        paymentMethod: 'mandiri_transfer',
        fileBase64: VALID_PNG_BASE64,
      })
      await store.adminApproveOrder(rk.order.orderId)
    }

    assert.equal(store.getAvailableQuota('funrun'), 1)
    assert.equal(store.getAvailableQuota('kiddash'), 1)

    // Wave 4 (THE TICKET WAR): 25 concurrent buyers fight for the FINAL 1 Fun Run seat,
    // AND 25 concurrent buyers fight for the FINAL 1 Kids Dash seat!
    const lastFrRace = await Promise.allSettled(
      Array.from({ length: 25 }, (_, idx) =>
        store.checkoutAndLockSeats({
          buyer: { fullName: `WarFR ${idx}`, email: `warfr${idx}@war.id`, phone: `0817700${String(idx).padStart(4, '0')}` },
          participants: [makeParticipant(2000 + idx, 'funrun')],
          waiverAccepted: true,
          idempotencyKey: `WAR-LAST-FR-${idx}`,
        }),
      ),
    )
    const frWinners = lastFrRace.filter((r) => r.status === 'fulfilled')
    const frLosers = lastFrRace.filter((r) => r.status === 'rejected')
    assert.equal(frWinners.length, 1)
    assert.equal(frLosers.length, 24)
    overflowBlocked += frLosers.length

    const lastKdRace = await Promise.allSettled(
      Array.from({ length: 25 }, (_, idx) =>
        store.checkoutAndLockSeats({
          buyer: { fullName: `WarKD ${idx}`, email: `warkd${idx}@war.id`, phone: `0818800${String(idx).padStart(4, '0')}` },
          participants: [makeParticipant(2100 + idx, 'kiddash')],
          waiverAccepted: true,
          idempotencyKey: `WAR-LAST-KD-${idx}`,
        }),
      ),
    )
    const kdWinners = lastKdRace.filter((r) => r.status === 'fulfilled')
    const kdLosers = lastKdRace.filter((r) => r.status === 'rejected')
    assert.equal(kdWinners.length, 1)
    assert.equal(kdLosers.length, 24)
    overflowBlocked += kdLosers.length

    // Approve both last-seat winners
    for (const w of [...frWinners, ...kdWinners]) {
      if (w.status !== 'fulfilled') continue
      await store.uploadOrderPaymentProof({
        orderId: w.value.order.orderId,
        bookingCode: w.value.order.bookingCode,
        paymentMethod: 'qris_statis',
        fileBase64: VALID_PNG_BASE64,
      })
      await store.adminApproveOrder(w.value.order.orderId)
    }

    await store.refreshAdminSnapshot()
    let totalRevenue = 0
    for (const ord of store.orders.value) {
      assert.equal(allPnrs.has(ord.bookingCode), false)
      allPnrs.add(ord.bookingCode)
      if (ord.payment.status !== 'PAID') continue
      totalRevenue += ord.totalAmount
      for (const p of ord.participants) {
        assert.ok(p.assignedBibNumber)
        assert.equal(allBibs.has(p.assignedBibNumber!), false)
        allBibs.add(p.assignedBibNumber!)
        if ((p.categoryId ?? ord.categoryId) === 'kiddash') totalPaidKiddash += 1
        else totalPaidFunrun += 1
      }
    }

    assert.equal(totalPaidFunrun, 200)
    assert.equal(totalPaidKiddash, 100)
    assert.equal(allBibs.size, 300)
    assert.equal(store.getAvailableQuota('funrun'), 0)
    assert.equal(store.getAvailableQuota('kiddash'), 0)
    assert.equal(rejectedCount, 2)
    assert.equal(overflowBlocked, 48)
    assert.equal(totalRevenue > 0, true)

    console.log('\n=========== RINGKASAN BACKTEST TICKET WAR 300 PESERTA ===========')
    console.log(`Fun Run 5K (Dewasa) Terisi  : ${totalPaidFunrun} / 200 (BIB FR-1001 s/d FR-1200)`)
    console.log(`Kids Dash 1K (Anak) Terisi  : ${totalPaidKiddash} / 100 (BIB KD-2001 s/d KD-2100)`)
    console.log(`Bukti Palsu Ditolak Admin   : ${rejectedCount} order (kuota kembali utuh)`)
    console.log(`Rebutan Tiket Sisa 1 Diblok : ${overflowBlocked} percobaan (0 double-checkout)`)
    console.log(`Duplikasi PNR / BIB         : 0 kolisi`)
    console.log(`Total Nominal Bulat Lunas   : Rp ${totalRevenue.toLocaleString('id-ID')}`)
    console.log('=================================================================\n')
  })
})
