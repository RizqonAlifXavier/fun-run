import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import {
  ADMIN_COOKIE_NAME,
  parseCookieValue,
  processAdminAuthAction,
  processAdminSessionCheck,
  resetAdminAuthRateLimitsForTests,
} from '../server/adminAuthCore.mjs'
import {
  processSendETicketRequest,
  renderServerETicketHtml,
  validateAndNormalizeETicketOrder,
} from '../server/emailCore.mjs'
import { resetRateLimitsForTests } from '../server/securityGuard.mjs'
import { DEFAULT_PG_CONFIG } from '@/data/defaultConfig'
import {
  clearGatewaySessionCache,
  createPaymentSession,
  MANDIRI_SNAP_PATHS,
} from '@/services/paymentGateway'
import {
  generateIdempotencyKey,
  stopStoreClock,
  useFunrunStore,
} from '@/stores/funrunStore'
import type { ParticipantBio, RaceCategoryId } from '@/types/funrun'
import { escapeCsvCell, parseLocalDateTime, resolveActiveTier } from '@/utils/pricing'
import {
  constantTimeEqual,
  isValidEmail,
  isValidIndonesianPhone,
  sanitizeBibName,
  sanitizeText,
  toE164IndonesianPhone,
} from '@/utils/security'

function makeParticipant(index: number, categoryId: RaceCategoryId): ParticipantBio {
  const padded = String(index).padStart(4, '0')
  return {
    id: `p-test-${categoryId}-${padded}`,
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

describe('JTOWN Superhero Run 2027 — Security, Payment Gateway & 300-Buyer Backtest Suite', () => {
  const store = useFunrunStore()

  beforeEach(() => {
    store.resetDemoData()
    clearGatewaySessionCache()
    store.setSalesMode('open')
  })

  after(() => {
    stopStoreClock()
  })

  it('1. Security & Input Sanitization: XSS/CSV defense, server Admin PIN auth + signed HttpOnly cookie, and anti-Open-Relay email guard', async () => {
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

    // --- SERVER-SIDE ADMIN AUTH (Timing-Safe PIN + Signed HttpOnly Cookie + Lockout) ---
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

    // Fail-closed when ADMIN_PIN is missing
    const unconfiguredRes = processAdminAuthAction({}, { action: 'login', pin: '2026' }, { headers: sameOriginHeaders })
    assert.equal(unconfiguredRes.status, 503)
    assert.equal(unconfiguredRes.payload.configured, false)

    // Cross-origin CSRF attempt rejected with 403
    const csrfRes = processAdminAuthAction(
      adminEnv,
      { action: 'login', pin: adminEnv.ADMIN_PIN },
      { headers: { host: 'funrun.vercel.app', origin: 'https://evil.example' } },
    )
    assert.equal(csrfRes.status, 403)

    // Brute-force lockout after 5 wrong attempts (server-side per-IP)
    for (let i = 0; i < 4; i++) {
      const bad = processAdminAuthAction(adminEnv, { action: 'login', pin: 'wrong-pin' }, { headers: sameOriginHeaders })
      assert.equal(bad.status, 401)
    }
    const fifthBad = processAdminAuthAction(adminEnv, { action: 'login', pin: 'wrong-pin' }, { headers: sameOriginHeaders })
    assert.equal(fifthBad.status, 429)
    assert.equal((fifthBad.payload.lockoutSec ?? 0) > 0, true)

    // Even the correct PIN is rejected while locked out
    const lockedGood = processAdminAuthAction(
      adminEnv,
      { action: 'login', pin: adminEnv.ADMIN_PIN },
      { headers: sameOriginHeaders },
    )
    assert.equal(lockedGood.status, 429)
    assert.equal(lockedGood.payload.authenticated, false)

    // Valid login from a fresh IP issues signed HttpOnly; SameSite=Strict; Secure cookie
    const okLogin = processAdminAuthAction(
      adminEnv,
      { action: 'login', pin: adminEnv.ADMIN_PIN },
      { headers: { ...sameOriginHeaders, 'x-forwarded-for': '203.0.113.11' } },
    )
    assert.equal(okLogin.status, 200)
    assert.equal(okLogin.payload.authenticated, true)
    const setCookie = okLogin.headers['Set-Cookie'] ?? ''
    assert.equal(setCookie.includes('HttpOnly'), true)
    assert.equal(setCookie.includes('SameSite=Strict'), true)
    assert.equal(setCookie.includes('Secure'), true)

    const cookiePair = setCookie.split(';')[0] ?? ''
    const checkValid = processAdminSessionCheck(adminEnv, { headers: { cookie: cookiePair } })
    assert.equal(checkValid.payload.authenticated, true)

    // Tampered cookie signature is rejected
    const token = parseCookieValue(cookiePair, ADMIN_COOKIE_NAME)
    const tamperedCookie = `${ADMIN_COOKIE_NAME}=${token.slice(0, -2)}ff`
    const checkTampered = processAdminSessionCheck(adminEnv, { headers: { cookie: tamperedCookie } })
    assert.equal(checkTampered.payload.authenticated, false)

    // --- SERVER-SIDE EMAIL ANTI-OPEN-RELAY GUARD ---
    // 1. Cross-origin spam rejected with 403
    const crossOriginMail = await processSendETicketRequest(
      {},
      { to: 'victim@example.com', subject: 'Phishing', html: '<a href="https://evil.example">Click</a>' },
      { headers: { host: 'funrun.vercel.app', origin: 'https://spammer.example' } },
    )
    assert.equal(crossOriginMail.status, 403)

    // 2. Arbitrary raw HTML payload without valid structured order rejected with 400
    const rawHtmlMail = await processSendETicketRequest(
      {},
      { to: 'victim@example.com', subject: 'Phishing', html: '<a href="https://evil.example">Click</a>' },
      { headers: sameOriginHeaders },
    )
    assert.equal(rawHtmlMail.status, 400)

    // 3. Valid structured order strips injected HTML tags & phishing URLs on server
    const normalized = validateAndNormalizeETicketOrder({
      bookingCode: 'JTR-ABC123',
      orderId: 'JTR-2027-1001-ABCD',
      buyerName: '<b>Budi</b> https://evil.example/steal',
      totalAmount: 155000,
      paidAt: '2026-11-30T10:00:00.000Z',
      channelName: 'Mandiri Virtual Account',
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
      const serverHtml = renderServerETicketHtml(normalized.order)
      assert.equal(serverHtml.includes('<script>'), false)
      assert.equal(serverHtml.includes('evil.example'), false)
      assert.equal(serverHtml.includes('phish.site'), false)
      assert.equal(serverHtml.includes('Budi Santoso'), true)
    }
  })

  it('2. Pricing Schedule Engine: switches accurately across Coming Soon, Early Bird, Presale, and Reguler', () => {
    const tiers = store.tiers.value
    const beforeEarlyBird = parseLocalDateTime('2026-12-01T08:00')
    const duringEarlyBird = parseLocalDateTime('2026-12-12T10:00')
    const duringPresale1 = parseLocalDateTime('2026-12-20T14:00')
    const duringReguler = parseLocalDateTime('2027-01-15T12:00')

    assert.equal(resolveActiveTier(tiers, beforeEarlyBird).phase, 'COMING_SOON')

    const eb = resolveActiveTier(tiers, duringEarlyBird)
    assert.equal(eb.phase, 'OPEN')
    assert.equal(eb.activeTier.id, 'early-bird')
    assert.equal(eb.activeTier.prices.funrun, 155000)
    assert.equal(eb.activeTier.prices.kiddash, 105000)

    const ps1 = resolveActiveTier(tiers, duringPresale1)
    assert.equal(ps1.activeTier.id, 'presale-1')
    assert.equal(ps1.activeTier.prices.funrun, 185000)

    const reg = resolveActiveTier(tiers, duringReguler)
    assert.equal(reg.activeTier.id, 'reguler')
    assert.equal(reg.activeTier.prices.funrun, 225000)
  })

  it('3. Anti Double-Payment Guards: blocks rapid double-click, duplicate idempotency key, and duplicate active PENDING buyer', async () => {
    const mandiriVa = store.enabledChannels.value.find((c) => c.id === 'mandiri_va')!
    const participant = makeParticipant(1, 'funrun')
    const sharedKey = generateIdempotencyKey()

    // Simulate rapid double-click firing two concurrent calls with the same idempotencyKey
    const [firstAttempt, secondAttempt] = await Promise.allSettled([
      store.createOrderAndPayment({
        categoryId: 'funrun',
        participants: [participant],
        waiverAccepted: true,
        channel: mandiriVa,
        idempotencyKey: sharedKey,
      }),
      store.createOrderAndPayment({
        categoryId: 'funrun',
        participants: [participant],
        waiverAccepted: true,
        channel: mandiriVa,
        idempotencyKey: sharedKey,
      }),
    ])

    assert.equal(firstAttempt.status, 'fulfilled')
    assert.equal(store.orders.value.length, 1, 'Must only create exactly 1 order on double-click')

    // Replay same idempotencyKey after completion -> returns existing order without creating new VA
    const replay = await store.createOrderAndPayment({
      categoryId: 'funrun',
      participants: [participant],
      waiverAccepted: true,
      channel: mandiriVa,
      idempotencyKey: sharedKey,
    })
    assert.equal(replay.blockedDuplicate, true)
    assert.equal(replay.order.orderId, firstAttempt.value.order.orderId)
    assert.equal(store.orders.value.length, 1)

    // Same buyer tries with a fresh idempotencyKey while first VA is still PENDING
    const duplicatePending = await store.createOrderAndPayment({
      categoryId: 'funrun',
      participants: [participant],
      waiverAccepted: true,
      channel: mandiriVa,
      idempotencyKey: generateIdempotencyKey(),
    })
    assert.equal(duplicatePending.blockedDuplicate, true)
    assert.equal(duplicatePending.order.orderId, firstAttempt.value.order.orderId)
    assert.equal(
      secondAttempt.status === 'rejected' || duplicatePending.blockedDuplicate,
      true,
    )
  })

  it('4. Bank Mandiri SNAP BI Production Adapter: auto-retries transient HTTP 502/503 and recovers delayed webhooks via Inquiry API', async () => {
    const originalFetch = globalThis.fetch
    let createVaCalls = 0
    let inquiryCalls = 0
    const capturedHeaders: Array<Record<string, string>> = []

    const prodConfig = {
      ...structuredClone(DEFAULT_PG_CONFIG),
      mode: 'production' as const,
      apiBaseUrl: 'https://openapi.bankmandiri.co.id/openapi',
      webhookUrl: 'https://api.jtownfunrun.id/webhooks/mandiri-snap',
    }

    store.updatePgConfig(prodConfig)
    const mandiriVa = store.enabledChannels.value.find((c) => c.id === 'mandiri_va')!

    try {
      globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const hdrs = (init?.headers ?? {}) as Record<string, string>
        capturedHeaders.push(hdrs)

        if (url.endsWith(MANDIRI_SNAP_PATHS.createVa)) {
          createVaCalls += 1
          if (createVaCalls === 1) {
            // Simulate transient Bank Gateway 502 Bad Gateway during high traffic
            return new Response('Bad Gateway', { status: 502, statusText: 'Bad Gateway' })
          }
          return new Response(
            JSON.stringify({
              responseCode: '2002700',
              virtualAccountData: {
                virtualAccountNo: '   8950820270009991',
                trxId: 'BMRI-PROD-TX-9991',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }

        if (url.endsWith(MANDIRI_SNAP_PATHS.inquiryVa)) {
          inquiryCalls += 1
          // Simulate Bank Mandiri confirming buyer already paid in Livin' ("00" = Paid)
          return new Response(
            JSON.stringify({
              responseCode: '2002600',
              virtualAccountData: {
                paymentFlagStatus: '00',
                trxDateTime: new Date().toISOString(),
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }

        return new Response('Not Found', { status: 404 })
      }

      // Also verify HTTP (non-HTTPS) is rejected in production mode
      await assert.rejects(
        () =>
          createPaymentSession(
            {
              orderId: 'JTR-2027-SEC-1',
              idempotencyKey: generateIdempotencyKey(),
              amount: 155000,
              channel: mandiriVa,
              customerName: 'Uji HTTPS',
              customerEmail: 'https@jtown.id',
              customerPhone: '081234567890',
              description: 'Test HTTPS enforcement',
            },
            { ...prodConfig, apiBaseUrl: 'http://insecure.example.com' },
          ),
        /HTTPS/,
      )

      // Order succeeds transparently despite the first 502 Bad Gateway!
      const created = await store.createOrderAndPayment({
        categoryId: 'funrun',
        participants: [makeParticipant(77, 'funrun')],
        waiverAccepted: true,
        channel: mandiriVa,
        idempotencyKey: generateIdempotencyKey(),
      })

      assert.equal(createVaCalls, 2, 'Should retry transient 502 once and succeed')
      assert.equal(
        capturedHeaders[0]?.['X-Idempotency-Key'],
        capturedHeaders[1]?.['X-Idempotency-Key'],
        'Retry must carry identical X-Idempotency-Key',
      )
      assert.equal(
        capturedHeaders[0]?.['X-EXTERNAL-ID'],
        capturedHeaders[1]?.['X-EXTERNAL-ID'],
        'Retry must carry identical SNAP X-EXTERNAL-ID',
      )
      assert.equal(created.order.payment.status, 'PENDING')

      // Simulate webhook not arriving -> buyer clicks "Cek / Sinkronkan Status Pembayaran"
      const synced = await store.syncOrderPaymentStatus(created.order.orderId)
      assert.equal(inquiryCalls, 1)
      assert.equal(synced.changed, true)
      assert.equal(synced.order?.payment.status, 'PAID')
      assert.ok(synced.order?.participants[0]?.assignedBibNumber?.startsWith('FR-'))
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('5. Stuck Expiry Sweep, Late PAID Settlement Reconciliation ("Bayar di Detik Terakhir"), & Amount Tampering Guard', async () => {
    const mandiriVa = store.enabledChannels.value.find((c) => c.id === 'mandiri_va')!
    const created = await store.createOrderAndPayment({
      categoryId: 'kiddash',
      participants: [makeParticipant(88, 'kiddash')],
      waiverAccepted: true,
      channel: mandiriVa,
      idempotencyKey: generateIdempotencyKey(),
    })

    const orderId = created.order.orderId
    assert.equal(store.getReservedPendingCount('kiddash'), 1)

    // Simulate 16 minutes passing -> auto-expiry sweep marks order EXPIRED and releases reserved seat
    const futureMs = Date.now() + 16 * 60 * 1000
    const sweptCount = store.sweepExpiredPendingOrders(futureMs)
    assert.equal(sweptCount, 1)
    assert.equal(store.getOrderById(orderId)?.payment.status, 'EXPIRED')
    assert.equal(store.getReservedPendingCount('kiddash', futureMs), 0)

    // Reject webhook with tampered/mismatched paidAmount
    const tampered = store.handlePaymentWebhook(orderId, 'PAID', 'Tampered callback', {
      paidAmount: 10000,
    })
    assert.equal(tampered.blocked, true)
    assert.equal(store.getOrderById(orderId)?.payment.status, 'EXPIRED')

    // Late PAID webhook from Bank Mandiri arrives 2 seconds after local expiry with exact amount -> MUST BE HONORED!
    const expectedTotal = created.order.totalAmount
    const latePaid = store.handlePaymentWebhook(
      orderId,
      'PAID',
      'Mandiri settlement confirmed at 14:59:59',
      { paidAmount: expectedTotal },
    )
    assert.equal(latePaid.blocked, false)
    assert.equal(latePaid.order?.payment.status, 'PAID')
    assert.equal(latePaid.order?.participants[0]?.assignedBibNumber, 'KD-2001')
    assert.equal(
      store.categories.value.find((c) => c.id === 'kiddash')?.registeredCount,
      1,
    )
    assert.equal(
      store.guardLogs.value.some((g) => g.reason === 'LATE_PAID_RECONCILED'),
      true,
    )

    // Subsequent duplicate PAID or late EXPIRED webhooks must NOT double-increment or revert PAID status
    const dupPaid = store.handlePaymentWebhook(orderId, 'PAID')
    const lateExpire = store.handlePaymentWebhook(orderId, 'EXPIRED')
    assert.equal(dupPaid.blocked, true)
    assert.equal(lateExpire.blocked, true)
    assert.equal(
      store.categories.value.find((c) => c.id === 'kiddash')?.registeredCount,
      1,
    )
  })

  it('6. Airline-Style Multi-Ticket Booking & Automatic E-Ticket Email: 1 buyer books 4 tickets (2 Fun Run 5K + 2 Kids Dash 1K) with different names', async () => {
    const mandiriVa = store.enabledChannels.value.find((c) => c.id === 'mandiri_va')!

    const familyParticipants: ParticipantBio[] = [
      {
        ...makeParticipant(201, 'funrun'),
        categoryId: 'funrun',
        fullName: 'Hendra Wijaya',
        bibName: 'HENDRA W',
        email: 'hendra.booker@jtown-test.id',
      },
      {
        ...makeParticipant(202, 'funrun'),
        categoryId: 'funrun',
        fullName: 'Maya Kusuma',
        bibName: 'MAYA K',
        email: 'maya.spouse@jtown-test.id',
      },
      {
        ...makeParticipant(203, 'kiddash'),
        categoryId: 'kiddash',
        fullName: 'Rafa Putra Wijaya',
        bibName: 'RAFA',
        email: '',
      },
      {
        ...makeParticipant(204, 'kiddash'),
        categoryId: 'kiddash',
        fullName: 'Nadia Putri Wijaya',
        bibName: 'NADIA',
        email: '',
      },
    ]

    const created = await store.createOrderAndPayment({
      categoryId: 'funrun',
      buyer: {
        fullName: 'Hendra Wijaya',
        email: 'hendra.booker@jtown-test.id',
        phone: '081288889999',
      },
      participants: familyParticipants,
      waiverAccepted: true,
      channel: mandiriVa,
      idempotencyKey: generateIdempotencyKey(),
    })

    // 2x Early Bird Fun Run (2 * 155,000) + 2x Early Bird Kids Dash (2 * 105,000) = 520,000
    assert.equal(created.order.quantity, 4)
    assert.equal(created.order.subtotal, 520000)
    assert.equal(created.order.totalAmount, 520000)
    assert.match(created.order.bookingCode, /^JTR-[A-Z0-9]{6}$/)
    assert.equal(store.getReservedPendingCount('funrun'), 2)
    assert.equal(store.getReservedPendingCount('kiddash'), 2)

    // Settle payment -> E-Ticket must automatically generate & send to hendra.booker@jtown-test.id + CC maya
    const settled = store.handlePaymentWebhook(created.order.orderId, 'PAID', undefined, {
      paidAmount: 520000,
    })
    assert.equal(settled.blocked, false)
    const paidOrd = settled.order!
    assert.equal(paidOrd.payment.status, 'PAID')
    assert.equal(paidOrd.eticket?.status, 'SENT')
    assert.equal(paidOrd.eticket?.recipientEmail, 'hendra.booker@jtown-test.id')
    assert.deepEqual(paidOrd.eticket?.ccEmails, ['maya.spouse@jtown-test.id'])
    assert.ok(paidOrd.eticket?.emailHtml?.includes('Hendra Wijaya'))
    assert.ok(paidOrd.eticket?.emailHtml?.includes('Maya Kusuma'))
    assert.ok(paidOrd.eticket?.emailHtml?.includes('Rafa Putra Wijaya'))
    assert.ok(paidOrd.eticket?.emailHtml?.includes('Nadia Putri Wijaya'))
    assert.ok(paidOrd.eticket?.emailHtml?.includes(paidOrd.bookingCode))

    // Check per-category BIB & individual E-Ticket numbers
    assert.equal(paidOrd.participants[0]?.assignedBibNumber, 'FR-1001')
    assert.equal(paidOrd.participants[1]?.assignedBibNumber, 'FR-1002')
    assert.equal(paidOrd.participants[2]?.assignedBibNumber, 'KD-2001')
    assert.equal(paidOrd.participants[3]?.assignedBibNumber, 'KD-2002')
    assert.equal(new Set(paidOrd.participants.map((p) => p.ticketNumber)).size, 4)

    // Lookup by Booking Code works
    const foundByPnr = store.findOrders(paidOrd.bookingCode)
    assert.equal(foundByPnr[0]?.orderId, paidOrd.orderId)

    // Resend E-Ticket to alternate email works
    const resent = await store.resendOrderETicketEmail(paidOrd.orderId, 'sekretaris@kantor.id')
    assert.equal(resent.ok, true)
    assert.equal(resent.eticket?.recipientEmail, 'sekretaris@kantor.id')

    // Verify honest NEEDS_SMTP_CONFIG status when live /api/send-eticket reports SMTP not configured yet
    const originalFetch = globalThis.fetch
    try {
      store.updateEmailConfig({
        ...store.emailConfig.value,
        mode: 'production',
        apiEndpoint: 'https://api.jtownfunrun.id/api/send-eticket',
      })
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({ ok: false, configured: false, error: 'SMTP belum diatur' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      const unconfiguredRes = await store.resendOrderETicketEmail(
        paidOrd.orderId,
        'danu@jtown.id',
      )
      assert.equal(unconfiguredRes.ok, false)
      assert.equal(unconfiguredRes.eticket?.status, 'NEEDS_SMTP_CONFIG')
    } finally {
      globalThis.fetch = originalFetch
      store.updateEmailConfig({
        ...store.emailConfig.value,
        mode: 'sandbox',
        apiEndpoint: '/api/send-eticket',
      })
    }
  })

  it('7. FULL 300-BUYER BACKTEST: concurrent waves, mixed channels, expiries, retries, delayed webhooks, E-Ticket emails & exact quota/revenue reconciliation', async () => {
    // Configure exact 300-participant event allocation: 200 Fun Run 5K + 100 Kids Dash 1K = 300 total seats
    const funrunCat = store.categories.value.find((c) => c.id === 'funrun')!
    const kiddashCat = store.categories.value.find((c) => c.id === 'kiddash')!
    funrunCat.quota = 200
    kiddashCat.quota = 100

    const channels = store.enabledChannels.value
    assert.ok(channels.length >= 6)

    // Phase A: 20 early buyers create PENDING orders (12 Fun Run + 8 Kids Dash) then abandon them (timeout)
    const abandonedPromises = Array.from({ length: 20 }, (_, i) => {
      const catId: RaceCategoryId = i < 12 ? 'funrun' : 'kiddash'
      const ch = channels[i % channels.length]!
      return store.createOrderAndPayment({
        categoryId: catId,
        participants: [makeParticipant(5000 + i, catId)],
        waiverAccepted: true,
        channel: ch,
        idempotencyKey: generateIdempotencyKey(),
      })
    })
    const abandonedCreated = await Promise.all(abandonedPromises)
    assert.equal(abandonedCreated.length, 20)
    assert.equal(store.getAvailableQuota('funrun'), 188)
    assert.equal(store.getAvailableQuota('kiddash'), 92)

    // Expire those 20 abandoned orders -> all 300 seats must become available again (0 stuck seats!)
    const futureExpiryMs = Date.now() + 20 * 60 * 1000
    const expiredReleased = store.sweepExpiredPendingOrders(futureExpiryMs)
    assert.equal(expiredReleased, 20)
    assert.equal(store.getAvailableQuota('funrun', futureExpiryMs), 200)
    assert.equal(store.getAvailableQuota('kiddash', futureExpiryMs), 100)

    // Phase B: 300 Real Buyers (200 Fun Run 5K + 100 Kids Dash 1K) hit checkout in high-concurrency bursts!
    // Mix of 260 single-runner orders + 20 two-runner family/friend orders = 280 orders = 300 total participants!
    // - Fun Run: 180 single orders + 10 two-runner orders = 190 orders (200 participants)
    // - Kids Dash: 80 single orders + 10 two-runner orders = 90 orders (100 participants)
    interface BuyerPlan {
      planIdx: number
      categoryId: RaceCategoryId
      runnerCount: number
      scenario: 'NORMAL_WEBHOOK' | 'FAILED_THEN_RETRY' | 'LATE_AFTER_EXPIRY' | 'DUPLICATE_WEBHOOK'
    }

    const plans: BuyerPlan[] = []
    let pCounter = 1
    for (let i = 0; i < 190; i++) {
      const runnerCount = i < 180 ? 1 : 2
      const scenario: BuyerPlan['scenario'] =
        i < 10
          ? 'FAILED_THEN_RETRY'
          : i < 16
            ? 'LATE_AFTER_EXPIRY'
            : i < 36
              ? 'DUPLICATE_WEBHOOK'
              : 'NORMAL_WEBHOOK'
      plans.push({ planIdx: pCounter++, categoryId: 'funrun', runnerCount, scenario })
    }
    for (let i = 0; i < 90; i++) {
      const runnerCount = i < 80 ? 1 : 2
      const scenario: BuyerPlan['scenario'] =
        i < 5
          ? 'FAILED_THEN_RETRY'
          : i < 9
            ? 'LATE_AFTER_EXPIRY'
            : i < 19
              ? 'DUPLICATE_WEBHOOK'
              : 'NORMAL_WEBHOOK'
      plans.push({ planIdx: pCounter++, categoryId: 'kiddash', runnerCount, scenario })
    }

    assert.equal(plans.length, 280)
    assert.equal(
      plans.reduce((sum, p) => sum + p.runnerCount, 0),
      300,
    )

    // Fire all 280 checkout orders concurrently in waves of 70 simultaneous buyers
    const createdOrdersByPlan = new Map<number, string>()
    for (let waveStart = 0; waveStart < plans.length; waveStart += 70) {
      const wave = plans.slice(waveStart, waveStart + 70)
      const waveResults = await Promise.all(
        wave.map((plan) => {
          const ch = channels[plan.planIdx % channels.length]!
          const participants = Array.from({ length: plan.runnerCount }, (_, k) =>
            makeParticipant(plan.planIdx * 10 + k, plan.categoryId),
          )
          return store.createOrderAndPayment({
            categoryId: plan.categoryId,
            participants,
            waiverAccepted: true,
            channel: ch,
            idempotencyKey: generateIdempotencyKey(),
            cardLast4: String(1000 + (plan.planIdx % 8999)),
          })
        }),
      )
      waveResults.forEach((res, idx) => {
        const plan = wave[idx]!
        assert.equal(res.blockedDuplicate, false)
        createdOrdersByPlan.set(plan.planIdx, res.order.orderId)
      })
    }

    // All 300 slots are now reserved by active PENDING orders -> 35 overflow buyers trying now MUST be rejected cleanly!
    const overflowAttempts = await Promise.allSettled(
      Array.from({ length: 35 }, (_, i) =>
        store.createOrderAndPayment({
          categoryId: i % 2 === 0 ? 'funrun' : 'kiddash',
          participants: [makeParticipant(9000 + i, i % 2 === 0 ? 'funrun' : 'kiddash')],
          waiverAccepted: true,
          channel: channels[0]!,
          idempotencyKey: generateIdempotencyKey(),
        }),
      ),
    )
    assert.equal(
      overflowAttempts.every((r) => r.status === 'rejected'),
      true,
      'All 35 overflow buyers beyond 300 reserved seats must be blocked before VA creation',
    )

    // Process each of the 280 orders (300 participants) through its realistic payment lifecycle
    let retriedSuccessCount = 0
    let lateReconciledCount = 0
    let duplicateWebhooksBlockedCount = 0

    for (const plan of plans) {
      const initialOrderId = createdOrdersByPlan.get(plan.planIdx)!
      const initialOrder = store.getOrderById(initialOrderId)!

      if (plan.scenario === 'FAILED_THEN_RETRY') {
        // First payment fails -> seat freed -> buyer immediately retries with Mandiri VA and pays!
        store.handlePaymentWebhook(initialOrderId, 'FAILED', 'Kartu ditolak / saldo kurang')
        const mandiriVa = channels.find((c) => c.id === 'mandiri_va')!
        const retried = await store.createOrderAndPayment({
          categoryId: plan.categoryId,
          participants: initialOrder.participants,
          waiverAccepted: true,
          channel: mandiriVa,
          idempotencyKey: generateIdempotencyKey(),
        })
        const settleRetry = store.handlePaymentWebhook(
          retried.order.orderId,
          'PAID',
          undefined,
          { paidAmount: retried.order.totalAmount },
        )
        assert.equal(settleRetry.blocked, false)
        assert.equal(settleRetry.order?.payment.status, 'PAID')
        retriedSuccessCount += 1
      } else if (plan.scenario === 'LATE_AFTER_EXPIRY') {
        // Local status flips to EXPIRED, then verified Bank Mandiri PAID callback arrives -> reconciled!
        store.handlePaymentWebhook(initialOrderId, 'EXPIRED')
        const reconciled = store.handlePaymentWebhook(
          initialOrderId,
          'PAID',
          'Late Mandiri settlement verified',
          { paidAmount: initialOrder.totalAmount },
        )
        assert.equal(reconciled.blocked, false)
        assert.equal(reconciled.order?.payment.status, 'PAID')
        lateReconciledCount += 1
      } else if (plan.scenario === 'DUPLICATE_WEBHOOK') {
        // Bank Mandiri fires webhook 3 times for the same order -> settled once, 2 duplicates blocked!
        const first = store.handlePaymentWebhook(initialOrderId, 'PAID', undefined, {
          paidAmount: initialOrder.totalAmount,
        })
        const second = store.handlePaymentWebhook(initialOrderId, 'PAID')
        const third = store.handlePaymentWebhook(initialOrderId, 'PAID')
        assert.equal(first.blocked, false)
        assert.equal(second.blocked, true)
        assert.equal(third.blocked, true)
        duplicateWebhooksBlockedCount += 2
      } else {
        // Normal settlement
        const settled = store.handlePaymentWebhook(initialOrderId, 'PAID', undefined, {
          paidAmount: initialOrder.totalAmount,
        })
        assert.equal(settled.blocked, false)
        assert.equal(settled.order?.payment.status, 'PAID')
      }
    }

    // === STRICT INVARIANT & ACCOUNTING AUDIT ACROSS ALL 300 PARTICIPANTS ===
    const allOrders = store.orders.value
    const paidOrders = allOrders.filter((o) => o.payment.status === 'PAID')
    const pendingOrders = allOrders.filter((o) => o.payment.status === 'PENDING')

    // 1. Zero stuck PENDING orders
    assert.equal(pendingOrders.length, 0, 'Zero orders may remain stuck in PENDING state')

    // 2. Exact order & participant counts (280 paid orders = 300 paid participants)
    assert.equal(paidOrders.length, 280)
    const totalPaidParticipants = paidOrders.reduce((acc, o) => acc + o.participants.length, 0)
    assert.equal(totalPaidParticipants, 300, 'Must have exactly 300 PAID participants')
    assert.equal(funrunCat.registeredCount, 200, 'Fun Run 5K registeredCount must be exactly 200')
    assert.equal(kiddashCat.registeredCount, 100, 'Kids Dash 1K registeredCount must be exactly 100')
    assert.equal(store.getAvailableQuota('funrun'), 0)
    assert.equal(store.getAvailableQuota('kiddash'), 0)

    // 3. Zero duplicate Order IDs & zero duplicate Virtual Account numbers across all orders ever created
    const uniqueOrderIds = new Set(allOrders.map((o) => o.orderId))
    assert.equal(uniqueOrderIds.size, allOrders.length, 'Every Order ID must be 100% unique')

    const allVaNumbers = allOrders
      .map((o) => o.payment.vaNumber)
      .filter((va): va is string => Boolean(va))
    const uniqueVaNumbers = new Set(allVaNumbers)
    assert.equal(
      uniqueVaNumbers.size,
      allVaNumbers.length,
      'Every Virtual Account number must be 100% unique',
    )

    // 4. Every single one of the 300 paid participants has a unique BIB, unique E-Ticket number, and SENT E-Ticket email!
    const assignedBibs: string[] = []
    const issuedTicketNumbers: string[] = []
    const uniqueBookingCodes = new Set<string>()
    let expectedRevenue = 0
    let actualRevenue = 0
    let sentEmailsCount = 0

    for (const ord of paidOrders) {
      assert.ok(ord.payment.paidAt, `Order ${ord.orderId} must record paidAt timestamp`)
      assert.equal(ord.eticket?.status, 'SENT', `Order ${ord.orderId} must dispatch E-Ticket email automatically`)
      assert.ok(ord.eticket?.emailHtml?.includes(ord.bookingCode))
      sentEmailsCount += 1
      uniqueBookingCodes.add(ord.bookingCode)

      assert.equal(ord.totalAmount, ord.subtotal + ord.adminFee)
      expectedRevenue += ord.subtotal + ord.payment.adminFee
      actualRevenue += ord.totalAmount

      for (const p of ord.participants) {
        assert.ok(p.assignedBibNumber, `Participant ${p.fullName} in ${ord.orderId} missing BIB!`)
        assert.ok(p.ticketNumber, `Participant ${p.fullName} in ${ord.orderId} missing E-Ticket number!`)
        assignedBibs.push(p.assignedBibNumber)
        issuedTicketNumbers.push(p.ticketNumber)
      }
    }

    assert.equal(sentEmailsCount, 280, 'All 280 paid bookings must have E-Ticket emails SENT')
    assert.equal(uniqueBookingCodes.size, 280, 'All 280 Booking Codes (PNR) must be 100% unique')
    assert.equal(assignedBibs.length, 300, 'All 300 paid runners must receive BIB numbers')
    assert.equal(
      new Set(assignedBibs).size,
      300,
      'All 300 BIB numbers must be 100% collision-free',
    )
    assert.equal(
      new Set(issuedTicketNumbers).size,
      300,
      'All 300 individual E-Ticket numbers must be 100% unique',
    )
    assert.equal(actualRevenue, expectedRevenue, 'Total IDR revenue must reconcile to the exact Rupiah')
    assert.ok(assignedBibs.includes('FR-1001') && assignedBibs.includes('FR-1200'))
    assert.ok(assignedBibs.includes('KD-2001') && assignedBibs.includes('KD-2100'))

    // 5. Verify CSV export integrity across all recorded orders
    const csv = store.exportParticipantsCsv()
    const csvLines = csv.trim().split('\n')
    const totalRecordedRunners = allOrders.reduce((acc, o) => acc + o.participants.length, 0)
    assert.equal(csvLines.length, 1 + totalRecordedRunners)

    console.info(
      [
        '\n================ RINGKASAN BACKTEST 300 PESERTA ================',
        `Total Percobaan Transaksi   : ${allOrders.length + 35} percobaan`,
        `Order Lunas (PAID)          : ${paidOrders.length} order (${totalPaidParticipants} peserta)`,
        `  - Fun Run 5K (Dewasa)     : ${funrunCat.registeredCount} / ${funrunCat.quota} peserta (BIB FR-1001 s/d FR-1200)`,
        `  - Kids Dash 1K (Anak)     : ${kiddashCat.registeredCount} / ${kiddashCat.quota} peserta (BIB KD-2001 s/d KD-2100)`,
        `Order Kedaluwarsa Dilepas   : ${expiredReleased} slot kembali ke kuota otomatis`,
        `Gagal Lalu Retry Berhasil   : ${retriedSuccessCount} transaksi`,
        `Bayar Detik Akhir (Late OK) : ${lateReconciledCount} transaksi (0 pembayaran sukses yang hilang)`,
        `Webhook Ganda Diblokir      : ${duplicateWebhooksBlockedCount} duplikasi ditahan (0 double-BIB / double-kuota)`,
        `Overflow >300 Kuota Ditolak : ${overflowAttempts.length} percobaan ditahan sebelum VA dibuat`,
        `Order Nyangkut (PENDING)    : ${pendingOrders.length} (0 nyangkut)`,
        `Email E-Ticket Terkirim     : ${sentEmailsCount} / ${paidOrders.length} kode booking (300 E-Ticket individu)`,
        `Duplikasi PNR/Order/VA/BIB  : 0 kolisi`,
        `Total Rekonsiliasi Dana     : Rp ${actualRevenue.toLocaleString('id-ID')} (100% cocok)`,
        '================================================================\n',
      ].join('\n'),
    )
  })
})
