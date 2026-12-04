import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import * as adminOrdersApi from '../api/admin-orders.js'
import * as ticketsApi from '../api/tickets.js'
import { ADMIN_COOKIE_NAME, createSignedSessionToken } from '../server/adminAuthCore.mjs'
import { resetRateLimitsForTests } from '../server/securityGuard.mjs'
import {
  handleAdminOrdersGet,
  handleAdminOrdersPost,
  handleTicketsGet,
  handleTicketsPost,
} from '../server/ticketApiHandlers.mjs'
import {
  createTicketStore,
  DEFAULT_SERVER_CATEGORIES,
  DEFAULT_SERVER_TIERS,
  detectImageMagicMime,
  getSharedTicketStore,
  MAX_TICKETS_PER_ORDER,
  OFFICIAL_QRIS_IMAGE_URL,
  OFFICIAL_QRIS_SHA256,
  resolveServerPricing,
} from '../server/ticketStoreCore.mjs'
import { createDefaultTiers, DEFAULT_CATEGORIES } from '@/data/defaultConfig'
import { setApiTransportForTests, stopStoreClock, useFunrunStore } from '@/stores/funrunStore'
import {
  exportFullReportXlsx,
  exportParticipantsBiodataXlsx,
  exportPaymentsRecapXlsx,
} from '@/utils/excelExport'
import { resolveActiveTier } from '@/utils/pricing'

const VALID_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

describe('Ticket War Atomic Reservation & Manual Payment Engine', () => {
  it('1. Enforces MAX_TICKETS_PER_ORDER = 4 and blocks 29 of 30 concurrent buyers racing for 1 last adult or child seat', async () => {
    assert.equal(MAX_TICKETS_PER_ORDER, 4)
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'funrun', quota: 1 })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'kiddash', quota: 1 })

    const adultRace = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        store.reserveOrder({
          idempotencyKey: `IDEMP-ADULT-${i}`,
          buyer: {
            fullName: `Runner ${i}`,
            email: `r${i}@test.id`,
            phone: `08120000${String(i).padStart(4, '0')}`,
          },
          participants: [
            {
              fullName: `Runner ${i}`,
              bibName: `RUN${i}`,
              categoryId: 'funrun',
              gender: 'Laki-laki',
              birthDate: '1995-01-01',
              bloodType: 'O',
              jerseySize: 'L',
              emergencyName: 'Wali',
              emergencyPhone: '081300001111',
            },
          ],
        }),
      ),
    )
    assert.equal(adultRace.filter((r) => r.ok).length, 1)
    assert.equal(adultRace.filter((r) => !r.ok && r.code === 'HELD_BY_OTHERS').length, 29)

    const childRace = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        store.reserveOrder({
          idempotencyKey: `IDEMP-KIDS-${i}`,
          buyer: {
            fullName: `Parent ${i}`,
            email: `p${i}@test.id`,
            phone: `08150000${String(i).padStart(4, '0')}`,
          },
          participants: [
            {
              fullName: `Kid ${i}`,
              bibName: `KID${i}`,
              categoryId: 'kiddash',
              gender: 'Perempuan',
              birthDate: '2018-05-05',
              bloodType: 'A',
              jerseySize: 'Kids M',
              emergencyName: 'Parent',
              emergencyPhone: '081500001111',
            },
          ],
        }),
      ),
    )
    assert.equal(childRace.filter((r) => r.ok).length, 1)
    assert.equal(childRace.filter((r) => !r.ok && r.code === 'HELD_BY_OTHERS').length, 29)
  })

  it('2. Rolls back mixed adult+child checkout when child quota is 0, stops 10m timer on proof upload, enforces 1 unverified order per buyer, and blocks over-quota expired approval', async () => {
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    const t0 = Date.parse('2026-12-12T10:00:00Z')
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'funrun', quota: 5 })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'kiddash', quota: 0 })

    // >4 tickets rejected
    const fiveTickets = await store.reserveOrder(
      {
        idempotencyKey: 'TOO-MANY-5',
        buyer: { fullName: 'Group', email: 'group@test.id', phone: '081277776666' },
        participants: Array.from({ length: 5 }, (_, idx) => ({
          fullName: `Member ${idx}`,
          bibName: `MEM${idx}`,
          categoryId: 'funrun' as const,
          gender: 'Laki-laki' as const,
          birthDate: '1995-01-01',
          bloodType: 'O',
          jerseySize: 'M',
          emergencyName: 'Wali',
          emergencyPhone: '081277776666',
        })),
      },
      t0,
    )
    assert.equal(fiveTickets.ok, false)

    // Mixed adult + child when child = 0 must NOT leak funrun seats
    const mixedFail = await store.reserveOrder(
      {
        idempotencyKey: 'MIX-FAIL-1',
        buyer: { fullName: 'Danu', email: 'danu@test.id', phone: '081299998888' },
        participants: [
          {
            fullName: 'Danu',
            bibName: 'DANU',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1995-01-01',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'A',
            emergencyPhone: '081211112222',
          },
          {
            fullName: 'Bima',
            bibName: 'BIMA',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2018-01-01',
            bloodType: 'O',
            jerseySize: 'Kids M',
            emergencyName: 'Danu',
            emergencyPhone: '081299998888',
          },
        ],
      },
      t0,
    )
    assert.equal(mixedFail.ok, false)
    const stateAfterRollback = await store.getPublicState(t0)
    assert.equal(
      stateAfterRollback.categories.find((c) => c.id === 'funrun')?.availableCount,
      5,
    )

    // Set kiddash quota = 1, Buyer A locks it (exact nominal, no unique code!) and lets 10m expire
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'kiddash', quota: 1 })
    const buyerA = await store.reserveOrder(
      {
        idempotencyKey: 'KD-A',
        buyer: { fullName: 'Buyer A', email: 'a@test.id', phone: '081211110001' },
        participants: [
          {
            fullName: 'Kid A',
            bibName: 'KIDA',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2018-01-01',
            bloodType: 'O',
            jerseySize: 'Kids S',
            emergencyName: 'A',
            emergencyPhone: '081211110001',
          },
        ],
      },
      t0,
    )
    assert.equal(buyerA.ok, true)
    if (!buyerA.ok) throw new Error('expected buyerA ok')
    assert.equal(buyerA.order.totalAmount % 1000, 0) // Exact nominal, zero surcharge
    assert.match(buyerA.order.paymentUniqueId ?? '', /^PAY-[A-F0-9]{8,}$/)

    // After 11 minutes Buyer A expires; Buyer B locks & uploads proof
    const t11 = t0 + 11 * 60 * 1000
    const buyerB = await store.reserveOrder(
      {
        idempotencyKey: 'KD-B',
        buyer: { fullName: 'Buyer B', email: 'b@test.id', phone: '081211110002' },
        participants: [
          {
            fullName: 'Kid B',
            bibName: 'KIDB',
            categoryId: 'kiddash',
            gender: 'Perempuan',
            birthDate: '2018-02-02',
            bloodType: 'B',
            jerseySize: 'Kids M',
            emergencyName: 'B',
            emergencyPhone: '081211110002',
          },
        ],
      },
      t11,
    )
    assert.equal(buyerB.ok, true)
    if (!buyerB.ok) throw new Error('expected buyerB ok')

    assert.equal(detectImageMagicMime(Buffer.from('%PDF-1.4 fake')), null)
    assert.equal(detectImageMagicMime(VALID_PNG), 'image/png')

    const uploaded = await store.submitPaymentProof(
      {
        orderId: buyerB.order.orderId,
        bookingCode: buyerB.order.bookingCode,
        paymentMethod: 'qris_statis',
        imageBuffer: VALID_PNG,
      },
      t11 + 5000,
    )
    assert.equal(uploaded.ok, true)

    // Buyer B CAN purchase another order after first order already uploaded proof (WAITING_VERIFICATION),
    // e.g. a parent who bought Kids Dash / Umum 5K separately — only concurrent UNPAID PENDING_PROOF holds are blocked!
    const secondWhileWaiting = await store.reserveOrder(
      {
        idempotencyKey: 'KD-B-SECOND',
        buyer: { fullName: 'Buyer B', email: 'b@test.id', phone: '081211110002' },
        participants: [
          {
            fullName: 'Buyer B Adult',
            bibName: 'BUYERB',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1992-02-02',
            bloodType: 'B',
            jerseySize: 'L',
            emergencyName: 'B',
            emergencyPhone: '081211110002',
          },
        ],
      },
      t11 + 8000,
    )
    assert.equal(secondWhileWaiting.ok, true)
    if (!secondWhileWaiting.ok) throw new Error('expected secondWhileWaiting ok')

    // Trying to open a concurrent UNPAID PENDING_PROOF hold with the same buyer contact is blocked
    const thirdWhilePendingProof = await store.reserveOrder(
      {
        idempotencyKey: 'KD-B-THIRD',
        buyer: { fullName: 'Buyer B', email: 'b@test.id', phone: '+6281211110002' },
        participants: [
          {
            fullName: 'Buyer B Adult 2',
            bibName: 'BUYERB2',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1992-02-02',
            bloodType: 'B',
            jerseySize: 'M',
            emergencyName: 'B',
            emergencyPhone: '081211110002',
          },
        ],
      },
      t11 + 8200,
    )
    assert.equal(thirdWhilePendingProof.ok, false)
    if (!thirdWhilePendingProof.ok) {
      assert.equal(thirdWhilePendingProof.code, 'BUYER_HAS_UNVERIFIED_ORDER')
    }

    // Cancel the extra adult hold cleanly so downstream quota checks are unaffected
    const cancelledSecond = await store.cancelOrderHold(
      {
        orderId: secondWhileWaiting.order.orderId,
        bookingCode: secondWhileWaiting.order.bookingCode,
        holdSecret: secondWhileWaiting.holdSecret,
      },
      t11 + 8500,
    )
    assert.equal(cancelledSecond.ok, true)

    // 45 minutes later, WAITING_VERIFICATION must NOT expire!
    const t60 = t11 + 45 * 60 * 1000
    const snap = await store.getAdminSnapshot(t60)
    assert.equal(
      snap.orders.find((o) => o.orderId === buyerB.order.orderId)?.payment.status,
      'WAITING_VERIFICATION',
    )

    // Admin trying to rescue-approve expired Buyer A must fail with 409 because Buyer B holds the 1 seat
    const rescueFail = await store.adminReviewOrder(
      { orderId: buyerA.order.orderId, decision: 'APPROVE' },
      t60,
    )
    assert.equal(rescueFail.ok, false)
    if (!rescueFail.ok) assert.equal(rescueFail.status, 409)

    // Admin approves Buyer B -> sequential BIB KD-2001 assigned!
    const approvedB = await store.adminReviewOrder(
      { orderId: buyerB.order.orderId, decision: 'APPROVE' },
      t60 + 1000,
    )
    assert.equal(approvedB.ok, true)
    if (approvedB.ok) {
      assert.equal(approvedB.order.payment.status, 'PAID')
      assert.equal(approvedB.order.participants[0]?.assignedBibNumber, 'KD-2001')
    }
  })

  it('3. Serverless API routes enforce Rival Hold-Cancel Guard, Disguised File Guard, and Admin Cookie Auth', async () => {
    process.env.ADMIN_PIN = 'TestAdminPin#2027'
    process.env.ADMIN_SESSION_SECRET = 'test-session-secret-minimum-32-characters!!'
    const shared = getSharedTicketStore(process.env)
    await shared.adminUpdateConfig({ action: 'reset_demo' })
    await shared.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })

    const baseHeaders = {
      'content-type': 'application/json',
      host: 'funrun.vercel.app',
      origin: 'https://funrun.vercel.app',
    }

    // 1. Checkout locks seat immediately on "Lanjut ke Pembayaran"
    const checkoutRes = await ticketsApi.POST(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          action: 'checkout',
          idempotencyKey: 'API-CHK-1',
          buyer: { fullName: 'Rina', email: 'rina@test.id', phone: '081234560099' },
          participants: [
            {
              fullName: 'Rina',
              bibName: 'RINA',
              categoryId: 'funrun',
              gender: 'Perempuan',
              birthDate: '1997-04-12',
              bloodType: 'A',
              jerseySize: 'M',
            },
          ],
        }),
      }),
    )
    assert.equal(checkoutRes.status, 200)
    const checkoutJson = (await checkoutRes.json()) as {
      ok: boolean
      holdSecret: string
      order: { orderId: string; bookingCode: string }
    }
    assert.equal(checkoutJson.ok, true)
    assert.equal(typeof checkoutJson.holdSecret, 'string')

    // 2. Rival buyer trying to cancel Rina's hold without holdSecret gets 403
    const rivalCancel = await ticketsApi.POST(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          action: 'cancel_hold',
          orderId: checkoutJson.order.orderId,
          bookingCode: checkoutJson.order.bookingCode,
          holdSecret: 'forged-wrong-secret',
        }),
      }),
    )
    assert.equal(rivalCancel.status, 403)

    // 3. Disguised PDF uploaded as receipt fails with 400 & oversized (>512KB) PNG fails with 413 while keeping hold alive
    const fakePdfRes = await ticketsApi.POST(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          action: 'upload_proof',
          orderId: checkoutJson.order.orderId,
          bookingCode: checkoutJson.order.bookingCode,
          paymentMethod: 'qris_statis',
          fileBase64: Buffer.from('%PDF-1.4 fake receipt').toString('base64'),
        }),
      }),
    )
    assert.equal(fakePdfRes.status, 400)

    const oversizedPng = Buffer.concat([VALID_PNG, Buffer.alloc(520 * 1024, 0x01)])
    const oversizedRes = await ticketsApi.POST(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          action: 'upload_proof',
          orderId: checkoutJson.order.orderId,
          bookingCode: checkoutJson.order.bookingCode,
          paymentMethod: 'qris_statis',
          fileBase64: oversizedPng.toString('base64'),
        }),
      }),
    )
    assert.equal(oversizedRes.status, 413)

    // Valid PNG upload succeeds -> WAITING_VERIFICATION
    const goodProofRes = await ticketsApi.POST(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          action: 'upload_proof',
          orderId: checkoutJson.order.orderId,
          bookingCode: checkoutJson.order.bookingCode,
          paymentMethod: 'mandiri_transfer',
          senderName: 'Rina Mandiri',
          fileBase64: VALID_PNG.toString('base64'),
        }),
      }),
    )
    assert.equal(goodProofRes.status, 200)

    // 4. Unauthenticated Admin API rejected with 401
    const unauthAdmin = await adminOrdersApi.GET(
      new Request('https://funrun.vercel.app/api/admin-orders'),
    )
    assert.equal(unauthAdmin.status, 401)

    // Authenticated Admin streams private proof image & approves order -> PAID + FR-1001
    const { token } = createSignedSessionToken(process.env)
    const adminCookie = `${ADMIN_COOKIE_NAME}=${token}`

    const proofImgRes = await adminOrdersApi.GET(
      new Request(
        `https://funrun.vercel.app/api/admin-orders?proofOrderId=${encodeURIComponent(checkoutJson.order.orderId)}`,
        { headers: { cookie: adminCookie } },
      ),
    )
    assert.equal(proofImgRes.status, 200)
    assert.equal(proofImgRes.headers.get('content-type'), 'image/png')

    const approveRes = await adminOrdersApi.POST(
      new Request('https://funrun.vercel.app/api/admin-orders', {
        method: 'POST',
        headers: { ...baseHeaders, cookie: adminCookie },
        body: JSON.stringify({ action: 'approve', orderId: checkoutJson.order.orderId }),
      }),
    )
    assert.equal(approveRes.status, 200)
    const approveJson = (await approveRes.json()) as {
      ok: boolean
      order: { payment: { status: string }; participants: Array<{ assignedBibNumber: string }> }
    }
    assert.equal(approveJson.order.payment.status, 'PAID')
    assert.equal(approveJson.order.participants[0]?.assignedBibNumber, 'FR-1001')
  })

  it('4. Server default tiers & quotas match the app defaults exactly (buyer is charged the price the UI shows)', () => {
    const appTiers = createDefaultTiers()
    assert.equal(DEFAULT_SERVER_TIERS.length, appTiers.length)
    for (const appTier of appTiers) {
      const serverTier = DEFAULT_SERVER_TIERS.find((t) => t.id === appTier.id)
      assert.ok(serverTier, `server tier ${appTier.id} missing`)
      assert.equal(serverTier.startAt, appTier.startAt, `${appTier.id}.startAt`)
      assert.equal(serverTier.endAt, appTier.endAt, `${appTier.id}.endAt`)
      assert.deepEqual(serverTier.prices, appTier.prices, `${appTier.id}.prices`)
    }
    for (const cat of DEFAULT_CATEGORIES) {
      const serverCat = DEFAULT_SERVER_CATEGORIES.find((c) => c.id === cat.id)
      assert.ok(serverCat, `server category ${cat.id} missing`)
      assert.equal(serverCat.quota, cat.quota, `${cat.id}.quota`)
      assert.equal(serverCat.bibPrefix, cat.bibPrefix, `${cat.id}.bibPrefix`)
      assert.equal(serverCat.nextBibSeq, cat.bibStartNumber, `${cat.id}.bibStart`)
    }
  })

  it('5. Server pricing/sales status resolves identically to the browser at tier boundaries, gaps, before-first and after-last', () => {
    process.env.TZ = 'Asia/Jakarta'
    const tiers = createDefaultTiers()
    const wib = (local: string) => Date.parse(`${local}:00+07:00`)
    const deriveSalesStatus = (
      mode: 'auto' | 'open' | 'coming_soon' | 'closed',
      browserPhase: 'COMING_SOON' | 'OPEN' | 'ENDED',
    ): 'COMING_SOON' | 'OPEN' | 'CLOSED' => {
      if (mode === 'coming_soon') return 'COMING_SOON'
      if (mode === 'closed') return 'CLOSED'
      if (mode === 'open') return 'OPEN'
      if (browserPhase === 'COMING_SOON') return 'COMING_SOON'
      if (browserPhase === 'ENDED') return 'CLOSED'
      return 'OPEN'
    }
    const instants = [
      wib('2026-12-05T21:00') - 1,
      wib('2026-12-05T21:00'),
      wib('2026-12-06T00:00') - 1,
      wib('2026-12-06T00:00'),
      wib('2026-12-13T23:59') - 1,
      wib('2026-12-14T00:00'),
      wib('2026-12-26T23:59') - 1,
      wib('2026-12-27T00:00'),
      wib('2027-01-05T23:59') - 1,
      wib('2027-01-06T12:00'),
      wib('2027-01-07T00:00'),
      wib('2027-01-10T23:59') - 1,
      wib('2027-01-11T00:00'),
    ]
    for (const mode of ['auto', 'open', 'coming_soon', 'closed'] as const) {
      for (const t of instants) {
        const browser = resolveActiveTier(tiers, t)
        const expectedStatus = deriveSalesStatus(mode, browser.phase)
        const server = resolveServerPricing(tiers, mode, t)
        const label = `${mode} @ ${new Date(t).toISOString()}`
        assert.equal(server.phase, expectedStatus, `status ${label}`)
        assert.equal(server.activeTier.id, browser.activeTier.id, `tier ${label}`)
        assert.deepEqual(server.activeTier.prices, browser.activeTier.prices, `prices ${label}`)
      }
    }
  })

  it('6. Enforces proof immutability, path-traversal guard, CANCELLED non-resurrection, +62/08 phone canonicalization, and anti-takeover PII masking', async () => {
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    const t0 = Date.parse('2026-12-12T10:00:00Z')
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })

    const first = await store.reserveOrder(
      {
        idempotencyKey: 'SEC-KEY-1',
        buyer: { fullName: 'Budi Santoso', email: 'budi.santoso@test.id', phone: '081233334444' },
        participants: [
          {
            fullName: 'Budi Santoso',
            bibName: 'BUDI',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1994-05-05',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Siti',
            emergencyPhone: '081200001111',
          },
        ],
      },
      t0,
    )
    assert.equal(first.ok, true)
    if (!first.ok) throw new Error('expected first ok')

    // Canonical phone match (+62812... === 0812...) from different session MUST NOT hijack/resume order
    const dupPhoneOtherSession = await store.reserveOrder(
      {
        idempotencyKey: 'SEC-KEY-OTHER-SESSION',
        buyer: { fullName: 'Rival', email: 'rival@test.id', phone: '+62 812-3333-4444' },
        participants: [
          {
            fullName: 'Rival',
            bibName: 'RIVAL',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1994-05-05',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Wali',
            emergencyPhone: '081200001111',
          },
        ],
      },
      t0 + 1000,
    )
    assert.equal(dupPhoneOtherSession.ok, false)
    if (!dupPhoneOtherSession.ok) {
      assert.equal(dupPhoneOtherSession.code, 'BUYER_HAS_UNVERIFIED_ORDER')
      assert.equal(dupPhoneOtherSession.existingOrder, undefined)
    }

    // Lookup via +62 variant finds the order, masks email & phone, strips buyerFingerprint, and redacts orderId for PENDING_PROOF
    const byPhone = await store.lookupPublicOrders('+6281233334444', t0 + 2000)
    assert.equal(byPhone.length, 1)
    assert.equal(byPhone[0]?.buyerFingerprint, undefined)
    assert.equal(byPhone[0]?.buyer?.email?.includes('***'), true)
    assert.equal(byPhone[0]?.buyer?.phone?.includes('••••'), true)
    assert.equal(byPhone[0]?.orderId, '')

    // Lookup via exact bookingCode still reveals orderId so buyer can upload on another device, without leaking raw email in eticket
    const byCode = await store.lookupPublicOrders(first.order.bookingCode, t0 + 2000)
    assert.equal(byCode.length, 1)
    assert.equal(byCode[0]?.buyerFingerprint, undefined)
    assert.equal(byCode[0]?.orderId, first.order.orderId)
    assert.equal(byCode[0]?.eticket?.lastNote?.includes('budi.santoso@example.com'), false)

    // Path traversal orderId is rejected with 400
    const traversal = await store.submitPaymentProof(
      {
        orderId: '../evil/overwrite',
        bookingCode: first.order.bookingCode,
        paymentMethod: 'qris_statis',
        imageBuffer: VALID_PNG,
      },
      t0 + 3000,
    )
    assert.equal(traversal.ok, false)
    if (!traversal.ok) assert.equal(traversal.status, 400)

    // Genuine proof upload transitions to WAITING_VERIFICATION
    const up1 = await store.submitPaymentProof(
      {
        orderId: first.order.orderId,
        bookingCode: first.order.bookingCode,
        paymentMethod: 'qris_statis',
        imageBuffer: VALID_PNG,
      },
      t0 + 4000,
    )
    assert.equal(up1.ok, true)

    // Overwriting WAITING_VERIFICATION proof is blocked with 409!
    const up2 = await store.submitPaymentProof(
      {
        orderId: first.order.orderId,
        bookingCode: first.order.bookingCode,
        paymentMethod: 'mandiri_transfer',
        imageBuffer: VALID_PNG,
      },
      t0 + 5000,
    )
    assert.equal(up2.ok, false)
    if (!up2.ok) assert.equal(up2.status, 409)

    // Cancelled hold becomes CANCELLED and CANNOT be resurrected by upload_proof,
    // AND reusing the same idempotencyKey creates a fresh active hold cleanly!
    const second = await store.reserveOrder(
      {
        idempotencyKey: 'SEC-CANCEL-KEY',
        buyer: { fullName: 'Siti', email: 'siti@test.id', phone: '081355556666' },
        participants: [
          {
            fullName: 'Siti',
            bibName: 'SITI',
            categoryId: 'kiddash',
            gender: 'Perempuan',
            birthDate: '2018-01-01',
            bloodType: 'A',
            jerseySize: 'Kids M',
            emergencyName: 'Ibu',
            emergencyPhone: '081355556666',
          },
        ],
      },
      t0 + 6000,
    )
    assert.equal(second.ok, true)
    if (!second.ok || !second.holdSecret) throw new Error('expected second hold')

    const cancelled = await store.cancelOrderHold(
      {
        orderId: second.order.orderId,
        bookingCode: second.order.bookingCode,
        holdSecret: second.holdSecret,
      },
      t0 + 7000,
    )
    assert.equal(cancelled.ok, true)

    const resurrectFail = await store.submitPaymentProof(
      {
        orderId: second.order.orderId,
        bookingCode: second.order.bookingCode,
        paymentMethod: 'qris_statis',
        imageBuffer: VALID_PNG,
      },
      t0 + 8000,
    )
    assert.equal(resurrectFail.ok, false)
    if (!resurrectFail.ok) assert.equal(resurrectFail.status, 409)

    // Reusing old idempotencyKey after CANCELLED yields a fresh PENDING_PROOF order (not dead CANCELLED row!)
    const rebookSameKey = await store.reserveOrder(
      {
        idempotencyKey: 'SEC-CANCEL-KEY',
        buyer: { fullName: 'Siti', email: 'siti@test.id', phone: '081355556666' },
        participants: [
          {
            fullName: 'Siti',
            bibName: 'SITI',
            categoryId: 'kiddash',
            gender: 'Perempuan',
            birthDate: '2018-01-01',
            bloodType: 'A',
            jerseySize: 'Kids M',
            emergencyName: 'Ibu',
            emergencyPhone: '081355556666',
          },
        ],
      },
      t0 + 9000,
    )
    assert.equal(rebookSameKey.ok, true)
    if (rebookSameKey.ok) {
      assert.equal(rebookSameKey.order.payment.status, 'PENDING_PROOF')
      assert.notEqual(rebookSameKey.order.orderId, second.order.orderId)
    }
  })

  it('7. Allows >10 consecutive Admin approvals from a single IP without hitting public email rate limits, and verifies server PAID status on buyer E-Ticket resend', async () => {
    resetRateLimitsForTests()
    const env = {
      ADMIN_PIN: 'AdminBatchPin#2027',
      ADMIN_SESSION_SECRET: 'batch-admin-secret-32-chars-minimum!!',
      PAYMENT_HOLD_MINUTES: '10',
    }
    const store = getSharedTicketStore(env)
    await store.adminUpdateConfig({ action: 'reset_demo' })
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })

    const singleAdminHeaders = {
      host: 'funrun.vercel.app',
      origin: 'https://funrun.vercel.app',
      'x-forwarded-for': '203.0.113.99',
    }

    let firstPaidOrderId = ''
    let firstPaidBookingCode = ''
    for (let i = 1; i <= 10; i++) {
      const r = await store.reserveOrder({
        idempotencyKey: `BATCH-IP-${i}`,
        buyer: { fullName: `Runner ${i}`, email: `batch${i}@test.id`, phone: `0812000100${String(i).padStart(2, '0')}` },
        participants: [
          {
            fullName: `Runner ${i}`,
            bibName: `RUN${i}`,
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1995-01-01',
            bloodType: 'O',
            jerseySize: 'M',
            emergencyName: 'Wali',
            emergencyPhone: '081200019999',
          },
        ],
      })
      assert.equal(r.ok, true)
      if (!r.ok) throw new Error('expected ok')
      const up = await store.submitPaymentProof({
        orderId: r.order.orderId,
        bookingCode: r.order.bookingCode,
        paymentMethod: 'qris_statis',
        senderName: `Runner ${i}`,
        imageBuffer: VALID_PNG,
      })
      assert.equal(up.ok, true)
      const app = await store.adminReviewOrder({
        orderId: r.order.orderId,
        decision: 'APPROVE',
        originHeaders: singleAdminHeaders,
      })
      assert.equal(app.ok, true)
      if (app.ok) {
        // Must NOT hit 429 rate-limit FAILED on approval #9 or #10!
        assert.notEqual(app.order.eticket?.status, 'FAILED')
        if (i === 1) {
          firstPaidOrderId = app.order.orderId
          firstPaidBookingCode = app.order.bookingCode
        }
      }
    }

    // Create 1 unpaid order and ensure buyer resend rejects unpaid orders with 409
    const unpaid = await store.reserveOrder({
      idempotencyKey: 'UNPAID-RESEND-1',
      buyer: { fullName: 'Unpaid', email: 'unpaid@test.id', phone: '081299990001' },
      participants: [
        {
          fullName: 'Unpaid',
          bibName: 'UNPAID',
          categoryId: 'funrun',
          gender: 'Laki-laki',
          birthDate: '1995-01-01',
          bloodType: 'O',
          jerseySize: 'L',
          emergencyName: 'Wali',
          emergencyPhone: '081299990001',
        },
      ],
    })
    assert.equal(unpaid.ok, true)
    if (!unpaid.ok) throw new Error('expected unpaid ok')

    const unpaidResend = await handleTicketsPost(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers: { ...singleAdminHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'resend_eticket',
          orderId: unpaid.order.orderId,
          bookingCode: unpaid.order.bookingCode,
        }),
      }),
      env,
    )
    assert.equal(unpaidResend.status, 409)

    const paidResend = await handleTicketsPost(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers: { ...singleAdminHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'resend_eticket',
          orderId: firstPaidOrderId,
          bookingCode: firstPaidBookingCode,
        }),
      }),
      env,
    )
    assert.equal(paidResend.status, 200)

    const paidPublicLookup = await store.lookupPublicOrders(firstPaidBookingCode)
    assert.equal(paidPublicLookup.length, 1)
    assert.equal(paidPublicLookup[0]?.buyerFingerprint, undefined)
    assert.equal(paidPublicLookup[0]?.buyer?.email?.includes('***'), true)
    assert.equal(paidPublicLookup[0]?.eticket?.recipientEmail?.includes('***'), true)
    assert.equal(JSON.stringify(paidPublicLookup[0]).includes('batch1@test.id'), false)
  })

  it('8. Validates supabase/schema.sql integrity and refuses stateful Vercel mutations when Supabase is unconfigured', async () => {
    const schemaSql = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf-8')
    assert.equal(schemaSql.includes('insert into public.event_settings (id)'), true)
    assert.equal(schemaSql.includes('v_settings public.event_settings%rowtype'), true)
    assert.equal(schemaSql.includes('create or replace function public.lookup_public_orders'), true)
    assert.equal(schemaSql.includes("'CANCELLED'"), true)
    assert.equal(schemaSql.includes("v_ord.payment_status = 'WAITING_VERIFICATION'"), true)
    assert.equal(schemaSql.includes("'ticketNumber'"), true)
    // reserve_ticket_order must acquire row lock BEFORE idempotency check & handle idx_orders_active_idempotency unique_violation
    const reserveFnStart = schemaSql.indexOf('create or replace function public.reserve_ticket_order')
    const reserveLockIdx = schemaSql.indexOf('perform 1 from public.race_categories order by id for update;', reserveFnStart)
    const reserveIdempIdx = schemaSql.indexOf('where idempotency_key = p_payload', reserveFnStart)
    assert.equal(reserveLockIdx > reserveFnStart && reserveLockIdx < reserveIdempIdx, true)
    assert.equal(schemaSql.includes('exception when unique_violation then'), true)
    assert.equal(schemaSql.includes('payment_unique_id text not null default'), true)
    assert.equal(schemaSql.includes('p_payment_unique_id text default null'), true)
    assert.equal(schemaSql.includes('PAYMENT_ID_MISMATCH'), true)
    assert.equal(schemaSql.includes('file_size_limit = 524288'), true)
    assert.equal(schemaSql.includes('idx_orders_active_stats'), true)
    assert.equal(schemaSql.includes('delete from public.orders'), true)
    const getPubStart = schemaSql.indexOf('create or replace function public.get_public_ticket_state')
    const getPubEnd = schemaSql.indexOf('$$;', getPubStart)
    const getPubBody = schemaSql.slice(getPubStart, getPubEnd)
    assert.equal(getPubBody.includes('sweep_expired_orders'), false)

    // On Vercel (VERCEL=1) without Supabase, ALL stateful mutations return 503, while GET /api/tickets uses Edge s-maxage=2 cache (and no-store on ?lookup=)
    const vercelNoSupabaseEnv = {
      VERCEL: '1',
      ADMIN_PIN: 'VercelPin#2027',
      ADMIN_SESSION_SECRET: 'vercel-secret-minimum-32-characters!!',
    }
    const pubCacheRes = await handleTicketsGet(
      new Request('https://funrun.vercel.app/api/tickets'),
      vercelNoSupabaseEnv,
    )
    assert.equal(pubCacheRes.status, 200)
    assert.equal(pubCacheRes.headers.get('cache-control')?.includes('s-maxage=2'), true)

    const lookupCacheRes = await handleTicketsGet(
      new Request('https://funrun.vercel.app/api/tickets?lookup=JTR-TEST'),
      vercelNoSupabaseEnv,
    )
    assert.equal(lookupCacheRes.status, 200)
    assert.equal(lookupCacheRes.headers.get('cache-control'), 'private, no-store')
    const { token } = createSignedSessionToken(vercelNoSupabaseEnv)
    const headers = {
      'content-type': 'application/json',
      host: 'funrun.vercel.app',
      origin: 'https://funrun.vercel.app',
      cookie: `${ADMIN_COOKIE_NAME}=${token}`,
    }

    const wlRes = await handleTicketsPost(
      new Request('https://funrun.vercel.app/api/tickets', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'waitlist', name: 'A', email: 'a@b.id', phone: '08123456789' }),
      }),
      vercelNoSupabaseEnv,
    )
    assert.equal(wlRes.status, 503)

    const quotaRes = await handleAdminOrdersPost(
      new Request('https://funrun.vercel.app/api/admin-orders', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'update_quota', categoryId: 'funrun', quota: 250 }),
      }),
      vercelNoSupabaseEnv,
    )
    assert.equal(quotaRes.status, 503)
  })

  it('9. Enforces 5 official waves (EB I 135k/25, EB II 155k/100, Presales 185k/100, Normal 225k/150, Gel.2 225k/50), flat Kids Dash (175k/150), and independent category controls', async () => {
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    const beforeAll = Date.parse('2026-12-05T10:00:00+07:00')
    const duringWar = Date.parse('2026-12-05T21:30:00+07:00')

    // Default 5 waves + Kids Dash 150 quota check
    const pub = await store.getPublicState(beforeAll)
    assert.equal(pub.tiers.length, 5)
    assert.deepEqual(
      pub.tiers.map((t) => [t.name, t.prices.funrun, t.prices.kiddash, t.waveQuota]),
      [
        ['Early Bird I', 135000, 175000, 25],
        ['Early Bird II', 155000, 175000, 100],
        ['Presales', 185000, 175000, 100],
        ['Normal', 225000, 175000, 150],
        ['Normal Gelombang 2', 225000, 175000, 50],
      ],
    )
    assert.equal(pub.categories.find((c) => c.id === 'funrun')?.quota, 427)
    assert.equal(pub.categories.find((c) => c.id === 'kiddash')?.quota, 150)

    // Reject saving != 5 tiers
    const sixTiersRejected = await store.adminUpdateConfig({
      action: 'save_tiers',
      tiers: [...pub.tiers, { ...pub.tiers[0], id: 'extra-6' }],
    })
    assert.equal(sixTiersRejected.ok, false)

    // Manual Open on Presales (185k) immediately overrides period even before WAR Ticket starts!
    const manualPresales = pub.tiers.map((t) =>
      t.id === 'presales' ? { ...t, mode: 'manual_open', enabled: true } : { ...t, mode: 'auto', enabled: true },
    )
    const savedManual = await store.adminUpdateConfig({ action: 'save_tiers', tiers: manualPresales })
    assert.equal(savedManual.ok, true)

    const checkoutPresales = await store.reserveOrder(
      {
        idempotencyKey: 'TIER-MANUAL-OPEN-1',
        buyer: { fullName: 'Andi', email: 'andi@tier.id', phone: '081212340001' },
        participants: [
          {
            fullName: 'Andi',
            bibName: 'ANDI',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1995-01-01',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Wali',
            emergencyPhone: '081212340001',
          },
        ],
      },
      beforeAll,
    )
    assert.equal(checkoutPresales.ok, true)
    if (checkoutPresales.ok) {
      assert.equal(checkoutPresales.order.tierName, 'Presales')
      assert.equal(checkoutPresales.order.subtotal, 185000)
      assert.equal(checkoutPresales.order.totalAmount, 185000)
      assert.match(checkoutPresales.order.paymentUniqueId ?? '', /^PAY-[A-F0-9]{8,}$/)
    }

    // Reset tiers to auto, then manually CLOSE Kids Dash 1K while Umum 5K stays open during WAR Ticket (135k)
    await store.adminUpdateConfig({ action: 'save_tiers', tiers: pub.tiers })
    await store.adminUpdateConfig({
      action: 'update_category_schedule',
      categoryId: 'kiddash',
      salesMode: 'manual_closed',
      openAt: '',
      closeAt: '',
    })

    const closedKidsRes = await store.reserveOrder(
      {
        idempotencyKey: 'CAT-CLOSED-KD-1',
        buyer: { fullName: 'Parent', email: 'parent@tier.id', phone: '081212340002' },
        participants: [
          {
            fullName: 'Kid',
            bibName: 'KID',
            categoryId: 'kiddash',
            gender: 'Perempuan',
            birthDate: '2018-01-01',
            bloodType: 'A',
            jerseySize: 'Kids M',
            emergencyName: 'Parent',
            emergencyPhone: '081212340002',
          },
        ],
      },
      duringWar,
    )
    assert.equal(closedKidsRes.ok, false)
    if (!closedKidsRes.ok) {
      assert.equal(closedKidsRes.status, 403)
      assert.equal(closedKidsRes.code, 'SALES_CLOSED')
    }

    // Umum 5K succeeds during WAR Ticket (Rp 135.000)
    const openAdultRes = await store.reserveOrder(
      {
        idempotencyKey: 'CAT-OPEN-FR-1',
        buyer: { fullName: 'Budi', email: 'budi@tier.id', phone: '081212340003' },
        participants: [
          {
            fullName: 'Budi',
            bibName: 'BUDI',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1993-01-01',
            bloodType: 'B',
            jerseySize: 'M',
            emergencyName: 'Wali',
            emergencyPhone: '081212340003',
          },
        ],
      },
      duringWar,
    )
    assert.equal(openAdultRes.ok, true)
    if (openAdultRes.ok) {
      assert.equal(openAdultRes.order.tierName, 'Early Bird I')
      assert.equal(openAdultRes.order.totalAmount, 135000)
    }

    // Reset Kids Dash to default full window (Dec 5 21:00..Jan 10 23:59): on Jan 6 gap, Umum 5K is paused COMING_SOON while Kids Dash stays OPEN at 175k!
    await store.adminUpdateConfig({
      action: 'update_category_schedule',
      categoryId: 'kiddash',
      salesMode: 'auto',
      openAt: '2026-12-05T21:00',
      closeAt: '2027-01-10T23:59',
    })
    const jan6Gap = Date.parse('2027-01-06T12:00:00+07:00')
    const gapUmumRes = await store.reserveOrder(
      {
        idempotencyKey: 'GAP-JAN6-UMUM',
        buyer: { fullName: 'JedaTester', email: 'jeda@tier.id', phone: '081212340099' },
        participants: [
          {
            fullName: 'JedaTester',
            bibName: 'JEDA',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1994-03-03',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Wali',
            emergencyPhone: '081212340099',
          },
        ],
      },
      jan6Gap,
    )
    assert.equal(gapUmumRes.ok, false)
    if (!gapUmumRes.ok) {
      assert.equal(gapUmumRes.status, 403)
      assert.equal(gapUmumRes.code, 'SALES_CLOSED')
    }

    const gapKidsRes = await store.reserveOrder(
      {
        idempotencyKey: 'GAP-JAN6-KIDS',
        buyer: { fullName: 'MamaKids', email: 'mamakids@tier.id', phone: '081212340098' },
        participants: [
          {
            fullName: 'DekKids',
            bibName: 'DEKKIDS',
            categoryId: 'kiddash',
            gender: 'Perempuan',
            birthDate: '2019-03-03',
            bloodType: 'A',
            jerseySize: 'Kids S',
            emergencyName: 'MamaKids',
            emergencyPhone: '081212340098',
          },
        ],
      },
      jan6Gap,
    )
    assert.equal(gapKidsRes.ok, true)
    if (gapKidsRes.ok) {
      assert.equal(gapKidsRes.order.totalAmount, 175000)
    }

    // Per-category automatic schedule window: Kids Dash opens automatically ONLY between Dec 5 22:00 and Dec 6 17:00
    await store.adminUpdateConfig({
      action: 'update_category_schedule',
      categoryId: 'kiddash',
      salesMode: 'auto',
      openAt: '2026-12-05T22:00',
      closeAt: '2026-12-06T17:00',
    })

    const beforeCatWindow = await store.reserveOrder(
      {
        idempotencyKey: 'CAT-AUTO-BEFORE',
        buyer: { fullName: 'P1', email: 'p1@tier.id', phone: '081212340004' },
        participants: [
          {
            fullName: 'K1',
            bibName: 'K1',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2018-01-01',
            bloodType: 'O',
            jerseySize: 'Kids S',
            emergencyName: 'P1',
            emergencyPhone: '081212340004',
          },
        ],
      },
      Date.parse('2026-12-05T21:30:00+07:00'),
    )
    assert.equal(beforeCatWindow.ok, false)

    const insideCatWindow = await store.reserveOrder(
      {
        idempotencyKey: 'CAT-AUTO-INSIDE',
        buyer: { fullName: 'P2', email: 'p2@tier.id', phone: '081212340005' },
        participants: [
          {
            fullName: 'K2',
            bibName: 'K2',
            categoryId: 'kiddash',
            gender: 'Perempuan',
            birthDate: '2018-01-01',
            bloodType: 'O',
            jerseySize: 'Kids M',
            emergencyName: 'P2',
            emergencyPhone: '081212340005',
          },
        ],
      },
      Date.parse('2026-12-05T23:00:00+07:00'),
    )
    assert.equal(insideCatWindow.ok, true)
    if (insideCatWindow.ok) {
      assert.equal(insideCatWindow.order.totalAmount, 175000)
    }

    const afterCatWindow = await store.reserveOrder(
      {
        idempotencyKey: 'CAT-AUTO-AFTER',
        buyer: { fullName: 'P3', email: 'p3@tier.id', phone: '081212340006' },
        participants: [
          {
            fullName: 'K3',
            bibName: 'K3',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2018-01-01',
            bloodType: 'O',
            jerseySize: 'Kids L',
            emergencyName: 'P3',
            emergencyPhone: '081212340006',
          },
        ],
      },
      Date.parse('2026-12-06T18:00:00+07:00'),
    )
    assert.equal(afterCatWindow.ok, false)
  })

  it('10. Enforces concert-style ticket war rules: blocks concurrent unpaid holds while allowing repeat/parent-child orders with identical name, email & WA', async () => {
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    const t0 = Date.parse('2026-12-12T10:00:00+07:00')
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })

    // 1a. Multi-ticket order (2x Umum 5K + 1x Kids Dash 1K) sharing parent/buyer email & canonical phone OR leaving participant email/WA empty SUCCEEDS!
    const sharedContactFamilyOrder = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-SHARED-FAMILY-OK',
        buyer: { fullName: 'Dewi Sartika', email: 'dewi@bio.id', phone: '081200010501' },
        participants: [
          {
            fullName: 'Dewi Sartika',
            bibName: 'DEWI 1',
            email: 'dewi@bio.id',
            phone: '081200010501',
            categoryId: 'funrun',
            gender: 'Perempuan',
            birthDate: '1995-03-15',
            bloodType: 'A',
            jerseySize: 'M',
            emergencyName: 'Ahmad',
            emergencyPhone: '081200010100',
          },
          {
            fullName: 'Siti Aminah',
            bibName: 'SITI 2',
            email: 'DEWI@BIO.ID',
            phone: '+6281200010501',
            categoryId: 'funrun',
            gender: 'Perempuan',
            birthDate: '1997-04-20',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Ahmad',
            emergencyPhone: '081200010100',
          },
          {
            fullName: 'Kiko Pratama',
            bibName: 'KIKO',
            email: '',
            phone: '',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2018-05-05',
            bloodType: 'B',
            jerseySize: 'Kids M',
            emergencyName: 'Dewi Sartika',
            emergencyPhone: '081200010501',
          },
        ],
      },
      t0,
    )
    assert.equal(sharedContactFamilyOrder.ok, true)

    // 1b. Invalid participant email format is still rejected cleanly with 400
    const badEmailOrder = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-BAD-PAX-EMAIL',
        buyer: { fullName: 'Budi Pemesan', email: 'budi.multi@bio.id', phone: '081200010188' },
        participants: [
          {
            fullName: 'Budi Satu',
            bibName: 'BUDI 1',
            email: 'not-an-email',
            phone: '',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1993-01-10',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Wali Satu',
            emergencyPhone: '081200010188',
          },
        ],
      },
      t0,
    )
    assert.equal(badEmailOrder.ok, false)
    if (!badEmailOrder.ok) assert.equal(badEmailOrder.status, 400)

    // 2. Parent Ahmad Yani buys Adult Umum 5K (Order #1) and uploads proof -> WAITING_VERIFICATION
    const firstOrder = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-ORDER-1',
        buyer: { fullName: 'Ahmad Yani', email: 'ahmad@bio.id', phone: '081200010101' },
        participants: [
          {
            fullName: 'Ahmad Yani',
            bibName: 'AHMAD',
            email: 'ahmad@bio.id',
            phone: '081200010101',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1992-07-10',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Siti',
            emergencyPhone: '081200010109',
          },
        ],
      },
      t0,
    )
    assert.equal(firstOrder.ok, true)
    if (!firstOrder.ok) throw new Error('expected firstOrder ok')

    const uploaded1 = await store.submitPaymentProof(
      {
        orderId: firstOrder.order.orderId,
        bookingCode: firstOrder.order.bookingCode,
        paymentMethod: 'qris_statis',
        imageBuffer: VALID_PNG,
      },
      t0 + 1000,
    )
    assert.equal(uploaded1.ok, true)

    // 3. Even BEFORE Admin approves Order #1 (still WAITING_VERIFICATION), Ahmad can return to buy Kids Dash 1K
    // using the EXACT SAME Name, Email, and WA (+62 variant), with blank child email/WA!
    const childOrderWhileWaiting = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-ORDER-2-KIDSDASH',
        buyer: { fullName: 'Ahmad Yani', email: 'ahmad@bio.id', phone: '+6281200010101' },
        participants: [
          {
            fullName: 'Arka Pratama',
            bibName: 'ARKA',
            email: '',
            phone: '',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2018-04-20',
            bloodType: 'B',
            jerseySize: 'Kids M',
            emergencyName: 'Ahmad Yani',
            emergencyPhone: '081200010101',
          },
        ],
      },
      t0 + 1500,
    )
    assert.equal(childOrderWhileWaiting.ok, true)
    if (!childOrderWhileWaiting.ok) throw new Error('expected childOrderWhileWaiting ok')

    // 4. While childOrderWhileWaiting is UNPAID (PENDING_PROOF), another simultaneous unpaid hold with same buyer Email OR canonical Phone is BLOCKED (409)
    const concurrentEmailBlocked = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-CONCURRENT-EMAIL',
        buyer: { fullName: 'Ahmad Yani', email: 'AHMAD@BIO.ID', phone: '081399990002' },
        participants: [
          {
            fullName: 'Raka Wijaya',
            bibName: 'RAKA',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1998-01-01',
            bloodType: 'O',
            jerseySize: 'M',
            emergencyName: 'Wali',
            emergencyPhone: '081399990002',
          },
        ],
      },
      t0 + 2000,
    )
    assert.equal(concurrentEmailBlocked.ok, false)
    if (!concurrentEmailBlocked.ok) {
      assert.equal(concurrentEmailBlocked.status, 409)
      assert.equal(concurrentEmailBlocked.code, 'BUYER_HAS_UNVERIFIED_ORDER')
    }

    const concurrentPhoneBlocked = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-CONCURRENT-PHONE',
        buyer: { fullName: 'Ahmad Yani', email: 'lain.phone@bio.id', phone: '081200010101' },
        participants: [
          {
            fullName: 'Raka Wijaya 2',
            bibName: 'RAKA2',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1998-01-01',
            bloodType: 'O',
            jerseySize: 'M',
            emergencyName: 'Wali',
            emergencyPhone: '081399990002',
          },
        ],
      },
      t0 + 2200,
    )
    assert.equal(concurrentPhoneBlocked.ok, false)
    if (!concurrentPhoneBlocked.ok) {
      assert.equal(concurrentPhoneBlocked.status, 409)
      assert.equal(concurrentPhoneBlocked.code, 'BUYER_HAS_UNVERIFIED_ORDER')
    }

    // 5. After parent uploads proof on Order #2 & Admin approves Order #1 (PAID), Ahmad can even buy Order #3 with exact same Name, Email, and WA!
    const uploaded2 = await store.submitPaymentProof(
      {
        orderId: childOrderWhileWaiting.order.orderId,
        bookingCode: childOrderWhileWaiting.order.bookingCode,
        paymentMethod: 'qris_statis',
        imageBuffer: VALID_PNG,
      },
      t0 + 2500,
    )
    assert.equal(uploaded2.ok, true)
    const approved1 = await store.adminReviewOrder(
      { orderId: firstOrder.order.orderId, decision: 'APPROVE' },
      t0 + 2700,
    )
    assert.equal(approved1.ok, true)

    const repeatOrderAfterPaid = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-ORDER-3-REPEAT',
        buyer: { fullName: 'Ahmad Yani', email: 'ahmad@bio.id', phone: '081200010101' },
        participants: [
          {
            fullName: 'Ahmad Yani',
            bibName: 'AHMAD 3',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1992-07-10',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Siti',
            emergencyPhone: '081200010109',
          },
        ],
      },
      t0 + 3000,
    )
    assert.equal(repeatOrderAfterPaid.ok, true)

    // Lookup by Email or Phone returns all 3 orders cleanly so parent can view Adult + Kids tickets together
    const byAhmadEmail = await store.lookupPublicOrders('ahmad@bio.id', t0 + 3100)
    const byAhmadPhone = await store.lookupPublicOrders('+6281200010101', t0 + 3100)
    assert.equal(byAhmadEmail.length, 3)
    assert.equal(byAhmadPhone.length, 3)

    // 6. When Admin REJECTS an unpaid/waiting order or a buyer cancels an unpaid hold, retrying with same Email & Phone succeeds immediately
    const rejectableOrder = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-REJECT-PREP',
        buyer: { fullName: 'Dian Kusuma', email: 'dian@bio.id', phone: '081399990005' },
        participants: [
          {
            fullName: 'Arka Pratama',
            bibName: 'ARKA3',
            email: '',
            phone: '',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2017-11-11',
            bloodType: 'O',
            jerseySize: 'Kids L',
            emergencyName: 'Dian Kusuma',
            emergencyPhone: '081399990005',
          },
        ],
      },
      t0 + 7000,
    )
    assert.equal(rejectableOrder.ok, true)
    if (!rejectableOrder.ok) throw new Error('expected rejectableOrder ok')

    await store.adminReviewOrder(
      { orderId: rejectableOrder.order.orderId, decision: 'REJECT', reason: 'Bukti invalid' },
      t0 + 8000,
    )
    const retryAfterReject = await store.reserveOrder(
      {
        idempotencyKey: 'BIO-RETRY-AFTER-REJECT',
        buyer: { fullName: 'Dian Kusuma', email: 'dian@bio.id', phone: '081399990005' },
        participants: [
          {
            fullName: 'Arka Pratama',
            bibName: 'ARKA3',
            categoryId: 'kiddash',
            gender: 'Laki-laki',
            birthDate: '2017-11-11',
            bloodType: 'O',
            jerseySize: 'Kids L',
            emergencyName: 'Dian Kusuma',
            emergencyPhone: '081399990005',
          },
        ],
      },
      t0 + 9000,
    )
    assert.equal(retryAfterReject.ok, true)

    // Verify SQL schema enforces normalize_id_phone + find_biodata_conflict_order
    const schemaSql = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf-8')
    assert.equal(schemaSql.includes('normalize_id_phone'), true)
    assert.equal(schemaSql.includes('DUPLICATE_BIODATA'), true)
  })

  it('11. Enforces per-wave Sold Out for Umum 5K (Early Bird I 25) while Kids Dash (175k/150) stays open + Referral codes JTOWNRUN1 & JTOWNRUN2 (1x each, active Dec 9, Admin approve/reject)', async () => {
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    const warTime = Date.parse('2026-12-05T21:15:00+07:00')

    // 1. Fill all 25 WAR Ticket seats (6x4 + 1x1 = 25 Umum 5K) and verify proof uploads confirm them -> WAR Ticket Sold Out!
    for (let i = 0; i < 6; i++) {
      const res = await store.reserveOrder(
        {
          idempotencyKey: `WAR-FILL-${i}`,
          buyer: { fullName: `WarGroup ${i}`, email: `wg${i}@war.id`, phone: `0811100010${i}` },
          participants: Array.from({ length: 4 }, (_, j) => ({
            fullName: `WarRunner ${i}-${j}`,
            bibName: `WR${i}${j}`,
            email: `warrunner.${i}.${j}@war.id`,
            phone: `081119${i}000${j}`,
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: `199${j}-02-0${j + 1}`,
            bloodType: 'O',
            jerseySize: 'M',
            emergencyName: `WarGroup ${i}`,
            emergencyPhone: `0811100010${i}`,
          })),
        },
        warTime + i * 1000,
      )
      assert.equal(res.ok, true)
      if (!res.ok) throw new Error('expected war reserve ok')
      await store.submitPaymentProof(
        {
          orderId: res.order.orderId,
          bookingCode: res.order.bookingCode,
          paymentMethod: 'qris_statis',
          imageBuffer: VALID_PNG,
        },
        warTime + i * 1000 + 500,
      )
    }

    const lastWarSeat = await store.reserveOrder(
      {
        idempotencyKey: 'WAR-FILL-25TH',
        buyer: { fullName: 'WarSolo 25', email: 'ws25@war.id', phone: '081110009999' },
        participants: [
          {
            fullName: 'WarSolo 25',
            bibName: 'WS25',
            categoryId: 'funrun',
            gender: 'Perempuan',
            birthDate: '1994-04-04',
            bloodType: 'A',
            jerseySize: 'S',
            emergencyName: 'Wali 25',
            emergencyPhone: '081110009999',
          },
        ],
      },
      warTime + 10000,
    )
    assert.equal(lastWarSeat.ok, true)
    if (!lastWarSeat.ok) throw new Error('expected 25th war seat ok')
    await store.submitPaymentProof(
      {
        orderId: lastWarSeat.order.orderId,
        bookingCode: lastWarSeat.order.bookingCode,
        paymentMethod: 'qris_statis',
        imageBuffer: VALID_PNG,
      },
      warTime + 10500,
    )

    // 26th Umum 5K in WAR Ticket must be blocked (Sold Out!), NOT fall through to Early Bird early!
    const overflowWar = await store.reserveOrder(
      {
        idempotencyKey: 'WAR-OVERFLOW-26TH',
        buyer: { fullName: 'WarOverflow 26', email: 'wo26@war.id', phone: '081110008888' },
        participants: [
          {
            fullName: 'WarOverflow 26',
            bibName: 'WO26',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1992-07-07',
            bloodType: 'B',
            jerseySize: 'L',
            emergencyName: 'Wali 26',
            emergencyPhone: '081110008888',
          },
        ],
      },
      warTime + 20000,
    )
    assert.equal(overflowWar.ok, false)

    // Meanwhile Kids Dash 1K STILL succeeds at Rp 175.000 even though WAR Ticket Umum 5K is Sold Out!
    const kidsDuringWarSoldOut = await store.reserveOrder(
      {
        idempotencyKey: 'WAR-KIDS-STILL-OPEN',
        buyer: { fullName: 'Bunda Anak', email: 'bunda@war.id', phone: '081110007777' },
        participants: [
          {
            fullName: 'Si Kecil',
            bibName: 'SIKECIL',
            categoryId: 'kiddash',
            gender: 'Perempuan',
            birthDate: '2018-09-09',
            bloodType: 'O',
            jerseySize: 'Kids M',
            emergencyName: 'Bunda Anak',
            emergencyPhone: '081110007777',
          },
        ],
      },
      warTime + 25000,
    )
    assert.equal(kidsDuringWarSoldOut.ok, true)
    if (kidsDuringWarSoldOut.ok) {
      assert.equal(kidsDuringWarSoldOut.order.totalAmount, 175000)
    }

    // 2. Referral JTOWNRUN1 & JTOWNRUN2 checks
    // 2a. Claiming on Early Bird II Dec 7 (BEFORE Dec 9 announcement) fails
    const dec7Time = Date.parse('2026-12-07T10:00:00+07:00')
    const ebOrderDec7 = await store.reserveOrder(
      {
        idempotencyKey: 'GV-DEC7-TRY',
        buyer: { fullName: 'Early Winner', email: 'ew7@gv.id', phone: '081220001111' },
        participants: [
          {
            fullName: 'Early Winner',
            bibName: 'EWIN7',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1995-05-05',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Wali',
            emergencyPhone: '081220001111',
          },
        ],
      },
      dec7Time,
    )
    assert.equal(ebOrderDec7.ok, true)
    if (!ebOrderDec7.ok) throw new Error('expected ebOrderDec7 ok')
    assert.equal(ebOrderDec7.order.totalAmount, 155000) // Early Bird II reopened fresh!

    const tooEarlyClaim = await store.claimGiveawayCode(
      {
        orderId: ebOrderDec7.order.orderId,
        bookingCode: ebOrderDec7.order.bookingCode,
        promoCode: 'JTOWNRUN1',
      },
      dec7Time + 1000,
    )
    assert.equal(tooEarlyClaim.ok, false)

    // 2b. On Dec 9, legacy/invalid codes and multi-ticket orders are rejected
    const dec9Time = Date.parse('2026-12-09T10:00:00+07:00')
    const wrongCode = await store.claimGiveawayCode(
      {
        orderId: ebOrderDec7.order.orderId,
        bookingCode: ebOrderDec7.order.bookingCode,
        promoCode: 'GVJT2027',
      },
      dec9Time,
    )
    assert.equal(wrongCode.ok, false)

    const multiOrder = await store.reserveOrder(
      {
        idempotencyKey: 'GV-MULTI-FAIL',
        buyer: { fullName: 'Multi Buyer', email: 'multi@gv.id', phone: '081220002222' },
        participants: [
          {
            fullName: 'Multi Satu',
            bibName: 'MULTI1',
            email: 'multi1@gv.id',
            phone: '081220002221',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1991-01-01',
            bloodType: 'A',
            jerseySize: 'M',
            emergencyName: 'Wali',
            emergencyPhone: '081220002222',
          },
          {
            fullName: 'Multi Dua',
            bibName: 'MULTI2',
            email: 'multi2@gv.id',
            phone: '081220002223',
            categoryId: 'funrun',
            gender: 'Perempuan',
            birthDate: '1992-02-02',
            bloodType: 'B',
            jerseySize: 'S',
            emergencyName: 'Wali',
            emergencyPhone: '081220002222',
          },
        ],
      },
      dec9Time,
    )
    assert.equal(multiOrder.ok, true)
    if (!multiOrder.ok) throw new Error('expected multi ok')
    const multiClaimRejected = await store.claimGiveawayCode(
      {
        orderId: multiOrder.order.orderId,
        bookingCode: multiOrder.order.bookingCode,
        promoCode: 'JTOWNRUN1',
      },
      dec9Time + 1000,
    )
    assert.equal(multiClaimRejected.ok, false)

    // 2c. Winner #1 claims JTOWNRUN1 -> Rp 0, WAITING_VERIFICATION, excluded from Early Bird II 100 paid quota!
    const win1Claim = await store.claimGiveawayCode(
      {
        orderId: ebOrderDec7.order.orderId,
        bookingCode: ebOrderDec7.order.bookingCode,
        promoCode: 'jtownrun1',
      },
      dec9Time + 2000,
    )
    assert.equal(win1Claim.ok, true)
    if (!win1Claim.ok) throw new Error('expected win1 ok')
    assert.equal(win1Claim.order.totalAmount, 0)
    assert.equal(win1Claim.order.isGiveaway, true)
    assert.equal(win1Claim.order.promoCode, 'JTOWNRUN1')
    assert.equal(win1Claim.order.payment.status, 'WAITING_VERIFICATION')

    const win2Order = await store.reserveOrder(
      {
        idempotencyKey: 'GV-WIN-2',
        buyer: { fullName: 'Winner Dua', email: 'w2@gv.id', phone: '081220003333' },
        participants: [
          {
            fullName: 'Winner Dua',
            bibName: 'WIN2',
            categoryId: 'funrun',
            gender: 'Perempuan',
            birthDate: '1996-06-06',
            bloodType: 'O',
            jerseySize: 'S',
            emergencyName: 'Wali 2',
            emergencyPhone: '081220003333',
          },
        ],
      },
      dec9Time + 3000,
    )
    assert.equal(win2Order.ok, true)
    if (!win2Order.ok) throw new Error('expected win2 ok')

    // Trying to reuse JTOWNRUN1 must fail even while JTOWNRUN2 is still open!
    const reuseCode1Blocked = await store.claimGiveawayCode(
      {
        orderId: win2Order.order.orderId,
        bookingCode: win2Order.order.bookingCode,
        promoCode: 'JTOWNRUN1',
      },
      dec9Time + 3500,
    )
    assert.equal(reuseCode1Blocked.ok, false)
    if (!reuseCode1Blocked.ok) {
      assert.equal(reuseCode1Blocked.status, 409)
    }

    const win2Claim = await store.claimGiveawayCode(
      {
        orderId: win2Order.order.orderId,
        bookingCode: win2Order.order.bookingCode,
        promoCode: 'jtownrun2',
      },
      dec9Time + 4000,
    )
    assert.equal(win2Claim.ok, true)
    if (win2Claim.ok) {
      assert.equal(win2Claim.order.promoCode, 'JTOWNRUN2')
    }

    // 2d. 3rd claimer must fail with 409 since both JTOWNRUN1 and JTOWNRUN2 are active!
    const win3Order = await store.reserveOrder(
      {
        idempotencyKey: 'GV-WIN-3',
        buyer: { fullName: 'Winner Tiga', email: 'w3@gv.id', phone: '081220004444' },
        participants: [
          {
            fullName: 'Winner Tiga',
            bibName: 'WIN3',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1997-07-07',
            bloodType: 'AB',
            jerseySize: 'XL',
            emergencyName: 'Wali 3',
            emergencyPhone: '081220004444',
          },
        ],
      },
      dec9Time + 5000,
    )
    assert.equal(win3Order.ok, true)
    if (!win3Order.ok) throw new Error('expected win3 ok')
    const win3Blocked = await store.claimGiveawayCode(
      {
        orderId: win3Order.order.orderId,
        bookingCode: win3Order.order.bookingCode,
        promoCode: 'JTOWNRUN2',
      },
      dec9Time + 6000,
    )
    assert.equal(win3Blocked.ok, false)
    if (!win3Blocked.ok) {
      assert.equal(win3Blocked.status, 409)
    }

    // Admin approves Winner #1 (0-amount E-Ticket must approve cleanly + keep Early Bird II paid quota untouched!)
    const approveWin1 = await store.adminReviewOrder(
      { orderId: ebOrderDec7.order.orderId, decision: 'APPROVE' },
      dec9Time + 7000,
    )
    assert.equal(approveWin1.ok, true)
    if (approveWin1.ok) {
      assert.equal(approveWin1.order.totalAmount, 0)
      assert.ok(approveWin1.order.participants[0]?.assignedBibNumber?.startsWith('FR-'))
    }

    // Admin rejects Winner #2 (JTOWNRUN2) -> JTOWNRUN1 stays locked, JTOWNRUN2 reopens so Winner #3 can claim!
    await store.adminReviewOrder(
      { orderId: win2Order.order.orderId, decision: 'REJECT', reason: 'Bukan pemilik kode referal resmi' },
      dec9Time + 8000,
    )
    const win3ReuseCode1Blocked = await store.claimGiveawayCode(
      {
        orderId: win3Order.order.orderId,
        bookingCode: win3Order.order.bookingCode,
        promoCode: 'JTOWNRUN1',
      },
      dec9Time + 8500,
    )
    assert.equal(win3ReuseCode1Blocked.ok, false)

    const win3AllowedAfterReject = await store.claimGiveawayCode(
      {
        orderId: win3Order.order.orderId,
        bookingCode: win3Order.order.bookingCode,
        promoCode: 'JTOWNRUN2',
      },
      dec9Time + 9000,
    )
    assert.equal(win3AllowedAfterReject.ok, true)
    if (win3AllowedAfterReject.ok) {
      assert.equal(win3AllowedAfterReject.order.promoCode, 'JTOWNRUN2')
    }

    const pubAfter = await store.getPublicState(dec9Time + 10000)
    assert.equal(pubAfter.giveaway.usedSlots, 2)
    assert.equal(pubAfter.giveaway.remainingSlots, 0)

    const schemaSql = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf-8')
    assert.equal(schemaSql.includes('claim_giveaway_order'), true)
    assert.equal(schemaSql.includes('JTOWNRUN1'), true)
    assert.equal(schemaSql.includes('JTOWNRUN2'), true)
    assert.equal(schemaSql.includes('GVJT2027'), false)
    assert.equal(schemaSql.includes('REFERRAL_CODE_USED'), true)
    assert.equal(schemaSql.includes('v_wave_quota'), true)
    assert.equal(schemaSql.includes('is_giveaway'), true)
  })

  it('12. Live buyer session safety: clears finished/submitted WAITING_VERIFICATION on new nav, preserves active 10m holds, refuses 409 takeover, and isolates admin snapshot', async () => {
    resetRateLimitsForTests()
    const env: Record<string, string> = {
      ADMIN_PIN: 'LiveSafeAdmin#2027',
      ADMIN_SESSION_SECRET: 'live-safe-hmac-secret-key-32-chars!!',
      PAYMENT_HOLD_MINUTES: '10',
    }
    const { token } = createSignedSessionToken(env)
    const adminCookie = `${ADMIN_COOKIE_NAME}=${token}`

    const storageMap = new Map<string, string>()
    const prevStorage = globalThis.sessionStorage
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v)
        },
        removeItem: (k: string) => {
          storageMap.delete(k)
        },
        clear: () => {
          storageMap.clear()
        },
        key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
        get length() {
          return storageMap.size
        },
      },
    })

    let ipStep = 10
    setApiTransportForTests(async (reqPath, init) => {
      ipStep += 1
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers = new Headers(init?.headers)
      headers.set('host', 'funrun.vercel.app')
      headers.set('origin', 'https://funrun.vercel.app')
      headers.set('x-forwarded-proto', 'https')
      headers.set('x-forwarded-for', `198.51.200.${ipStep}`)
      if (reqPath.startsWith('/api/admin-orders')) {
        headers.set('cookie', adminCookie)
      }
      const req = new Request(`https://funrun.vercel.app${reqPath}`, {
        method,
        headers,
        body: init?.body,
      })
      if (reqPath.startsWith('/api/admin-orders')) {
        return method === 'GET' ? handleAdminOrdersGet(req, env) : handleAdminOrdersPost(req, env)
      }
      return method === 'GET' ? handleTicketsGet(req, env) : handleTicketsPost(req, env)
    })

    try {
      const serverStore = getSharedTicketStore(env)
      await serverStore.adminUpdateConfig({ action: 'reset_demo' })
      const buyerStore = useFunrunStore()
      await buyerStore.setSalesMode('open')
      await buyerStore.refreshPublicState()

      // 1. First buyer reserves & uploads proof -> WAITING_VERIFICATION (e.g. Budi / siti / arka putra scenario)
      const firstCheckout = await buyerStore.checkoutAndLockSeats({
        buyer: { fullName: 'Budi Santoso', email: 'xavier@jtown.id', phone: '081255511101' },
        participants: [
          {
            id: 'p-1',
            categoryId: 'funrun',
            categoryName: 'Umum 5K',
            fullName: 'budi',
            bibName: 'BUDI',
            email: 'xavier@jtown.id',
            phone: '081255511101',
            gender: 'Laki-laki',
            birthDate: '1993-04-12',
            bloodType: 'O',
            jerseySize: '2XL',
            emergencyName: 'Siti',
            emergencyPhone: '081255511102',
          },
        ],
        waiverAccepted: true,
        preferredMethod: 'mandiri_transfer',
        idempotencyKey: buyerStore.rotateCheckoutIdempotencyKey(),
      })
      assert.equal(firstCheckout.order.payment.status, 'PENDING_PROOF')

      // While PENDING_PROOF & unexpired, openRegistrationTab() MUST keep the 10-min hold
      buyerStore.openRegistrationTab()
      assert.equal(buyerStore.getActiveSessionOrder()?.bookingCode, firstCheckout.order.bookingCode)

      const proofRes = await buyerStore.uploadOrderPaymentProof({
        orderId: firstCheckout.order.orderId,
        bookingCode: firstCheckout.order.bookingCode,
        paymentMethod: 'mandiri_transfer',
        fileBase64: `data:image/png;base64,${VALID_PNG.toString('base64')}`,
        senderName: 'Budi',
      })
      assert.equal(proofRes.ok, true)
      assert.equal(buyerStore.getActiveSessionOrder()?.payment.status, 'WAITING_VERIFICATION')

      // 2. Navigating back to Daftar Tiket / CTA MUST clear finished WAITING_VERIFICATION screen & reset tick
      const tickBefore = buyerStore.registrationResetTick.value
      const idempBefore = buyerStore.getOrCreateCheckoutIdempotencyKey()
      buyerStore.openRegistrationTab()
      assert.equal(buyerStore.getActiveSessionOrder(), null)
      assert.equal(buyerStore.registrationResetTick.value, tickBefore + 1)
      assert.notEqual(buyerStore.getOrCreateCheckoutIdempotencyKey(), idempBefore)

      // 3. Same buyer (xavier@jtown.id / 081255511101) CAN immediately buy Kids Dash after Adult order uploaded proof,
      // while a concurrent unpaid PENDING_PROOF hold still blocks another unpaid tab instead of hijacking the screen
      const repeatKidsCheckout = await buyerStore.checkoutAndLockSeats({
        buyer: { fullName: 'Budi Santoso', email: 'xavier@jtown.id', phone: '081255511101' },
        participants: [
          {
            id: 'p-2-kid',
            categoryId: 'kiddash',
            categoryName: 'Kids Dash 1K',
            fullName: 'Arka Budi',
            bibName: 'ARKA',
            email: '',
            phone: '',
            gender: 'Laki-laki',
            birthDate: '2018-06-15',
            bloodType: 'A',
            jerseySize: 'Kids 2XL',
            emergencyName: 'Budi Santoso',
            emergencyPhone: '081255511101',
          },
        ],
        waiverAccepted: true,
        preferredMethod: 'qris_statis',
        idempotencyKey: buyerStore.rotateCheckoutIdempotencyKey(),
      })
      assert.equal(repeatKidsCheckout.order.payment.status, 'PENDING_PROOF')

      // Opening another unpaid tab with the same buyer email while repeatKidsCheckout is PENDING_PROOF throws without hijacking
      buyerStore.saveActiveOrder(null)
      await assert.rejects(
        () =>
          buyerStore.checkoutAndLockSeats({
            buyer: { fullName: 'Nama Beda', email: 'xavier@jtown.id', phone: '081988887777' },
            participants: [
              {
                id: 'p-2',
                categoryId: 'funrun',
                categoryName: 'Umum 5K',
                fullName: 'Runner Beda',
                bibName: 'BEDA',
                email: '',
                phone: '',
                gender: 'Laki-laki',
                birthDate: '1991-01-01',
                bloodType: 'A',
                jerseySize: '3XL',
                emergencyName: 'Wali',
                emergencyPhone: '081988887778',
              },
            ],
            waiverAccepted: true,
            preferredMethod: 'qris_statis',
            idempotencyKey: buyerStore.rotateCheckoutIdempotencyKey(),
          }),
        /menunggu pembayaran/i,
      )
      assert.equal(buyerStore.getActiveSessionOrder(), null)
      const cancelRepeatKid = await buyerStore.cancelActiveHold(
        repeatKidsCheckout.order.orderId,
        repeatKidsCheckout.order.bookingCode,
      )
      assert.equal(cancelRepeatKid.ok, true)

      // 4. Stranger sharing exact same name "budi" with fresh email/WA/DOB checks out cleanly!
      const strangerCheckout = await buyerStore.checkoutAndLockSeats({
        buyer: { fullName: 'Budi Santoso', email: 'budi.baru.live@jtown.id', phone: '081977776666' },
        participants: [
          {
            id: 'p-3',
            categoryId: 'funrun',
            categoryName: 'Umum 5K',
            fullName: 'budi',
            bibName: 'BUDI2',
            email: 'budi.baru.live@jtown.id',
            phone: '081977776666',
            gender: 'Laki-laki',
            birthDate: '1999-08-19',
            bloodType: 'B',
            jerseySize: 'M',
            emergencyName: 'Wali Baru',
            emergencyPhone: '081977776667',
          },
        ],
        waiverAccepted: true,
        preferredMethod: 'qris_statis',
        idempotencyKey: buyerStore.rotateCheckoutIdempotencyKey(),
      })
      assert.equal(strangerCheckout.order.payment.status, 'PENDING_PROOF')

      // 5. Admin snapshot loads all orders, then switching portal to buyer strips admin orders from memory
      buyerStore.switchPortal('admin')
      await buyerStore.refreshAdminSnapshot()
      assert.equal(buyerStore.orders.value.length >= 2, true)
      buyerStore.switchPortal('buyer')
      assert.equal(buyerStore.orders.value.length, 1)
      assert.equal(buyerStore.orders.value[0]?.bookingCode, strangerCheckout.order.bookingCode)

      // 6. Multi-ticket checkout (3 tickets: 2x Umum 5K + 1x Kids Dash 1K):
      // Validates email format if typed, while ALLOWING shared parent/buyer phone/email or blank optional participant contacts!
      buyerStore.saveActiveOrder(null)
      await assert.rejects(
        () =>
          buyerStore.checkoutAndLockSeats({
            buyer: { fullName: 'Rama Wijaya', email: 'rama.multi@jtown.id', phone: '081266667777' },
            participants: [
              {
                id: 'm-1',
                categoryId: 'funrun',
                categoryName: 'Umum 5K',
                fullName: 'Rama Wijaya',
                bibName: 'RAMA W',
                email: 'email-tidak-valid',
                phone: '081266667777',
                gender: 'Laki-laki',
                birthDate: '1993-01-10',
                bloodType: 'O',
                jerseySize: 'L',
                emergencyName: 'Hendra Wijaya',
                emergencyPhone: '081299998888',
              },
            ],
            waiverAccepted: true,
            preferredMethod: 'qris_statis',
            idempotencyKey: buyerStore.rotateCheckoutIdempotencyKey(),
          }),
        /format email/i,
      )

      const multiSuccess = await buyerStore.checkoutAndLockSeats({
        buyer: { fullName: 'Rama Wijaya', email: 'rama.multi@jtown.id', phone: '081266667777' },
        participants: [
          {
            id: 'm-1',
            categoryId: 'funrun',
            categoryName: 'Umum 5K',
            fullName: 'Rama Wijaya',
            bibName: 'RAMA W',
            email: 'rama.multi@jtown.id',
            phone: '081266667777',
            gender: 'Laki-laki',
            birthDate: '1993-01-10',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Hendra Wijaya',
            emergencyPhone: '081299998888',
          },
          {
            id: 'm-2',
            categoryId: 'funrun',
            categoryName: 'Umum 5K',
            fullName: 'Sari Dewi',
            bibName: 'SARI DEWI',
            email: '',
            phone: '+6281266667777',
            gender: 'Perempuan',
            birthDate: '1995-05-05',
            bloodType: 'A',
            jerseySize: 'M',
            emergencyName: 'Hendra Wijaya',
            emergencyPhone: '081299998888',
          },
          {
            id: 'm-3',
            categoryId: 'kiddash',
            categoryName: 'Kids Dash 1K',
            fullName: 'Bima Wijaya',
            bibName: 'BIMA',
            email: '',
            phone: '',
            gender: 'Laki-laki',
            birthDate: '2018-06-15',
            bloodType: 'B',
            jerseySize: 'Kids M',
            emergencyName: 'Hendra Wijaya',
            emergencyPhone: '081299998888',
          },
        ],
        waiverAccepted: true,
        preferredMethod: 'qris_statis',
        idempotencyKey: buyerStore.rotateCheckoutIdempotencyKey(),
      })
      assert.equal(multiSuccess.order.payment.status, 'PENDING_PROOF')
      assert.deepEqual(
        multiSuccess.order.participants.map((p) => p.fullName),
        ['Rama Wijaya', 'Sari Dewi', 'Bima Wijaya'],
      )

      // Verify full Admin snapshot persisted all 3 participants & their synced emergency contact,
      // AND verify another order using same Name + DOB ("Rama Wijaya", "1993-01-10") with DIFFERENT email/phone succeeds!
      buyerStore.switchPortal('admin')
      await buyerStore.refreshAdminSnapshot()
      const savedMultiAdmin = buyerStore.getOrderById(multiSuccess.order.orderId)
      assert.ok(savedMultiAdmin)
      assert.equal(
        savedMultiAdmin.participants.every(
          (p) => p.emergencyName === 'Hendra Wijaya' && p.emergencyPhone === '6281299998888',
        ),
        true,
      )
      buyerStore.switchPortal('buyer')

      buyerStore.saveActiveOrder(null)
      const namesakeSameDobOrder = await buyerStore.checkoutAndLockSeats({
        buyer: { fullName: 'Rama Wijaya', email: 'rama.oranglain@jtown.id', phone: '081511112222' },
        participants: [
          {
            id: 'n-1',
            categoryId: 'funrun',
            categoryName: 'Umum 5K',
            fullName: 'Rama Wijaya',
            bibName: 'RAMA2',
            email: 'rama.oranglain@jtown.id',
            phone: '081511112222',
            gender: 'Laki-laki',
            birthDate: '1993-01-10',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Wali Lain',
            emergencyPhone: '081511112229',
          },
        ],
        waiverAccepted: true,
        preferredMethod: 'qris_statis',
        idempotencyKey: buyerStore.rotateCheckoutIdempotencyKey(),
      })
      assert.equal(namesakeSameDobOrder.order.payment.status, 'PENDING_PROOF')
    } finally {
      setApiTransportForTests(null)
      stopStoreClock()
      Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: prevStorage,
      })
    }
  })

  it('13. Single QRIS SHA-256 anti-hijack lock, 1x proof submission, duplicate receipt hash blocking, unpaid-approval guard, & multi-sheet XLSX export', async () => {
    // 1. Official QRIS binary file exists and matches pinned SHA-256 checksum exactly
    const qrisBytes = fs.readFileSync(path.resolve('public/images/qris-jtown.jpg'))
    const actualQrisHash = crypto.createHash('sha256').update(qrisBytes).digest('hex')
    assert.equal(actualQrisHash, OFFICIAL_QRIS_SHA256)

    // Even if env tries injecting a hostile external QRIS URL, server refuses & pins OFFICIAL_QRIS_IMAGE_URL
    const store = createTicketStore({
      PAYMENT_HOLD_MINUTES: '10',
      PAYMENT_QRIS_IMAGE_URL: 'https://evil-hijack.example/fake-qris.jpg',
    })
    const t0 = Date.parse('2026-12-12T11:00:00+07:00')
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })
    const pub = await store.getPublicState(t0)
    assert.equal(pub.paymentInfo.qrisImageUrl, OFFICIAL_QRIS_IMAGE_URL)
    assert.equal(pub.paymentInfo.qrisSha256, OFFICIAL_QRIS_SHA256)

    // Verify CSP header restricts external image injection (`https:` removed from img-src)
    const vercelJson = fs.readFileSync(path.resolve('vercel.json'), 'utf-8')
    assert.equal(vercelJson.includes("img-src 'self' data: blob:;"), true)

    // 2. Bank transfer attempts normalize cleanly to single QRIS JTOWN channel
    const ord1 = await store.reserveOrder(
      {
        idempotencyKey: 'QRIS-ONLY-1',
        preferredMethod: 'mandiri_transfer',
        buyer: { fullName: '=Budi Injection', email: 'qris1@jtown.id', phone: '081270001001' },
        participants: [
          {
            fullName: 'Budi QRIS',
            bibName: 'BUDI Q',
            email: 'qris1@jtown.id',
            phone: '081270001001',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1993-02-02',
            bloodType: 'O',
            jerseySize: 'L',
            emergencyName: 'Siti',
            emergencyPhone: '081270001009',
          },
        ],
      },
      t0,
    )
    assert.equal(ord1.ok, true)
    if (!ord1.ok) throw new Error('expected ord1 ok')
    assert.equal(ord1.order.payment.channelId, 'qris_statis')
    assert.equal(ord1.order.payment.channelName, 'QRIS Statis Resmi JTOWN')

    // 3. Unpaid PENDING_PROOF order MUST NOT be approvable by Admin before proof upload!
    const approveUnpaid = await store.adminReviewOrder(
      { orderId: ord1.order.orderId, decision: 'APPROVE' },
      t0 + 500,
    )
    assert.equal(approveUnpaid.ok, false)
    if (!approveUnpaid.ok) {
      assert.equal(approveUnpaid.status, 409)
      assert.equal(approveUnpaid.code, 'NO_PAYMENT_PROOF')
    }

    // 4. First real-size (>=256 bytes) PNG proof succeeds; 2nd upload on SAME order is blocked (max 1x)
    const realSizedPngA = Buffer.concat([VALID_PNG, Buffer.alloc(400, 0xaa)])
    const realSizedPngB = Buffer.concat([VALID_PNG, Buffer.alloc(400, 0xbb)])

    const firstUpload = await store.submitPaymentProof(
      {
        orderId: ord1.order.orderId,
        bookingCode: ord1.order.bookingCode,
        paymentMethod: 'mandiri_transfer',
        senderName: 'Budi QRIS GoPay',
        imageBuffer: realSizedPngA,
      },
      t0 + 1000,
    )
    assert.equal(firstUpload.ok, true)
    if (!firstUpload.ok) throw new Error('expected firstUpload ok')
    assert.equal(firstUpload.order.payment.channelId, 'qris_statis')

    const secondUploadBlocked = await store.submitPaymentProof(
      {
        orderId: ord1.order.orderId,
        bookingCode: ord1.order.bookingCode,
        paymentMethod: 'qris_statis',
        senderName: 'Budi Upload Lagi',
        imageBuffer: realSizedPngB,
      },
      t0 + 1500,
    )
    assert.equal(secondUploadBlocked.ok, false)
    if (!secondUploadBlocked.ok) assert.equal(secondUploadBlocked.status, 409)

    // 5. Order #2 trying to recycle Order #1's screenshot (same SHA-256!) is REJECTED (anti-fake-proof)
    const ord2 = await store.reserveOrder(
      {
        idempotencyKey: 'QRIS-ONLY-2',
        buyer: { fullName: 'Penipu Bukti', email: 'qris2@jtown.id', phone: '081270002002' },
        participants: [
          {
            fullName: 'Penipu Bukti',
            bibName: 'PENIPU',
            email: 'qris2@jtown.id',
            phone: '081270002002',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1994-03-03',
            bloodType: 'A',
            jerseySize: 'M',
            emergencyName: 'Wali 2',
            emergencyPhone: '081270002009',
          },
        ],
      },
      t0 + 2000,
    )
    assert.equal(ord2.ok, true)
    if (!ord2.ok) throw new Error('expected ord2 ok')
    assert.equal(ord1.order.totalAmount, ord1.order.subtotal)
    assert.equal(ord2.order.totalAmount, ord2.order.subtotal)
    assert.match(ord1.order.paymentUniqueId ?? '', /^PAY-[A-F0-9]{8,}$/)
    assert.match(ord2.order.paymentUniqueId ?? '', /^PAY-[A-F0-9]{8,}$/)
    assert.notEqual(ord1.order.paymentUniqueId, ord2.order.paymentUniqueId)

    // Tampered paymentUniqueId during upload_proof MUST be rejected with 409 PAYMENT_ID_MISMATCH
    const tamperedPayId = await store.submitPaymentProof(
      {
        orderId: ord2.order.orderId,
        bookingCode: ord2.order.bookingCode,
        paymentUniqueId: 'PAY-WRONG999',
        senderName: 'Pembeli Salah Session',
        imageBuffer: realSizedPngB,
      },
      t0 + 2200,
    )
    assert.equal(tamperedPayId.ok, false)
    if (!tamperedPayId.ok) {
      assert.equal(tamperedPayId.status, 409)
      assert.equal(tamperedPayId.code, 'PAYMENT_ID_MISMATCH')
    }

    // Uploading genuine distinct proof B for Order #2 succeeds (even if only 1 byte differs from Proof A!),
    // confirming distinct screenshots NEVER falsely collide on proof_hash
    const oneByteDiffPng = Buffer.from(realSizedPngA)
    oneByteDiffPng[oneByteDiffPng.length - 1] = oneByteDiffPng[oneByteDiffPng.length - 1]! ^ 0x01
    const distinctUpload2 = await store.submitPaymentProof(
      {
        orderId: ord2.order.orderId,
        bookingCode: ord2.order.bookingCode,
        paymentUniqueId: ord2.order.paymentUniqueId,
        senderName: 'Pembeli Kedua Valid',
        imageBuffer: oneByteDiffPng,
      },
      t0 + 2500,
    )
    assert.equal(distinctUpload2.ok, true)

    // Soft-warning policy: Order #3 with different paymentUniqueId submitting identical file bytes
    // is NOT hard-blocked at upload; it enters WAITING_VERIFICATION so Admin sees identical-hash alert & double-checks mutation.
    const ord3 = await store.reserveOrder(
      {
        idempotencyKey: 'QRIS-ONLY-3-SOFTWARN',
        buyer: { fullName: 'Pembeli Bank Sama', email: 'qris3@jtown.id', phone: '081270003333' },
        participants: [
          {
            fullName: 'Pembeli Bank Sama',
            bibName: 'BANK3',
            email: 'qris3@jtown.id',
            phone: '081270003333',
            categoryId: 'funrun',
            gender: 'Laki-laki',
            birthDate: '1992-07-07',
            bloodType: 'AB',
            jerseySize: 'XL',
            emergencyName: 'Wali 3',
            emergencyPhone: '081270003339',
          },
        ],
      },
      t0 + 2800,
    )
    assert.equal(ord3.ok, true)
    if (!ord3.ok) throw new Error('expected ord3 ok')
    assert.notEqual(ord3.order.paymentUniqueId, ord1.order.paymentUniqueId)

    const sameHashSoftPass = await store.submitPaymentProof(
      {
        orderId: ord3.order.orderId,
        bookingCode: ord3.order.bookingCode,
        paymentUniqueId: ord3.order.paymentUniqueId,
        senderName: 'Pembeli 3 Bank Sama',
        imageBuffer: realSizedPngA,
      },
      t0 + 3000,
    )
    assert.equal(sameHashSoftPass.ok, true)
    if (sameHashSoftPass.ok) {
      assert.equal(sameHashSoftPass.order.payment.status, 'WAITING_VERIFICATION')
    }
    await store.adminReviewOrder({ orderId: ord1.order.orderId, decision: 'APPROVE' }, t0 + 4000)

    // 5b. Concurrent double-tap checkout with identical idempotencyKey returns SAME hold without double-deducting quota
    const [tapA, tapB] = await Promise.all([
      store.reserveOrder(
        {
          idempotencyKey: 'DOUBLE-TAP-SAME-KEY',
          buyer: { fullName: 'Double Tap', email: 'dtap@jtown.id', phone: '081270003003' },
          participants: [
            {
              fullName: 'Double Tap',
              bibName: 'DTAP',
              email: 'dtap@jtown.id',
              phone: '081270003003',
              categoryId: 'funrun',
              gender: 'Perempuan',
              birthDate: '1996-04-04',
              bloodType: 'B',
              jerseySize: 'S',
              emergencyName: 'Wali DT',
              emergencyPhone: '081270003009',
            },
          ],
        },
        t0 + 4200,
      ),
      store.reserveOrder(
        {
          idempotencyKey: 'DOUBLE-TAP-SAME-KEY',
          buyer: { fullName: 'Double Tap', email: 'dtap@jtown.id', phone: '081270003003' },
          participants: [
            {
              fullName: 'Double Tap',
              bibName: 'DTAP',
              email: 'dtap@jtown.id',
              phone: '081270003003',
              categoryId: 'funrun',
              gender: 'Perempuan',
              birthDate: '1996-04-04',
              bloodType: 'B',
              jerseySize: 'S',
              emergencyName: 'Wali DT',
              emergencyPhone: '081270003009',
            },
          ],
        },
        t0 + 4200,
      ),
    ])
    assert.equal(tapA.ok, true)
    assert.equal(tapB.ok, true)
    if (tapA.ok && tapB.ok) {
      assert.equal(tapA.order.orderId, tapB.order.orderId)
      assert.equal(tapA.order.bookingCode, tapB.order.bookingCode)
    }

    // 5c. Concurrent same-millisecond proof uploads on SAME order accept strictly 1 & never collide on storagePath
    const [upTap1, upTap2] = await Promise.all([
      store.submitPaymentProof(
        {
          orderId: tapA.ok ? tapA.order.orderId : '',
          bookingCode: tapA.ok ? tapA.order.bookingCode : '',
          senderName: 'Tap One',
          imageBuffer: realSizedPngB,
        },
        t0 + 4300,
      ),
      store.submitPaymentProof(
        {
          orderId: tapA.ok ? tapA.order.orderId : '',
          bookingCode: tapA.ok ? tapA.order.bookingCode : '',
          senderName: 'Tap Two',
          imageBuffer: realSizedPngB,
        },
        t0 + 4300,
      ),
    ])
    assert.equal([upTap1.ok, upTap2.ok].filter(Boolean).length, 1)

    // 6. Verify admin DB snapshot exposes distinct SHA-256 hashes & nonce storage paths + generate .xlsx exports
    const adminSnap = await store.getAdminSnapshot(t0 + 5000)
    const adminOrd1 = adminSnap.orders.find((o) => o.orderId === ord1.order.orderId)
    const adminOrd2 = adminSnap.orders.find((o) => o.orderId === ord2.order.orderId)
    const adminOrd3 = adminSnap.orders.find((o) => o.orderId === ord3.order.orderId)
    assert.ok(adminOrd1?.payment.proofHash && adminOrd2?.payment.proofHash && adminOrd3?.payment.proofHash)
    assert.notEqual(adminOrd1.payment.proofHash, adminOrd2.payment.proofHash)
    assert.equal(adminOrd3.payment.proofHash, adminOrd1.payment.proofHash)
    assert.ok(adminOrd1?.payment.proofStoragePath && adminOrd2?.payment.proofStoragePath && adminOrd3?.payment.proofStoragePath)
    assert.notEqual(adminOrd1.payment.proofStoragePath, adminOrd2.payment.proofStoragePath)
    assert.notEqual(adminOrd1.payment.proofStoragePath, adminOrd3.payment.proofStoragePath)
    assert.equal(adminOrd1.payment.proofStoragePath.includes(ord1.order.paymentUniqueId ?? 'PAY-'), true)
    assert.match(adminOrd1.payment.proofStoragePath, /-[0-9a-f]{8}\.png$/)
    const fullXlsx = exportFullReportXlsx(adminSnap.orders, adminSnap.categories, adminSnap.tiers)
    const bioXlsx = exportParticipantsBiodataXlsx(adminSnap.orders)
    const payXlsx = exportPaymentsRecapXlsx(adminSnap.orders)

    for (const buf of [fullXlsx, bioXlsx, payXlsx]) {
      assert.equal(buf[0], 0x50) // 'P'
      assert.equal(buf[1], 0x4b) // 'K'
      assert.equal(buf[2], 0x03)
      assert.equal(buf[3], 0x04)
    }

    const fullStr = Buffer.from(fullXlsx).toString('utf-8')
    assert.equal(fullStr.includes('xl/workbook.xml'), true)
    assert.equal(fullStr.includes('xl/styles.xml'), true)
    assert.equal(fullStr.includes('xl/worksheets/sheet3.xml'), true)
    assert.equal(fullStr.includes('Ringkasan Keuangan'), true)
    assert.equal(fullStr.includes('Rekap Bukti &amp; Nominal'), true)
    assert.equal(fullStr.includes('ID Unik Pembayaran'), true)
    assert.equal(fullStr.includes(`Hash Sama dg ${ord3.order.bookingCode}`), true)
    assert.equal(fullStr.includes(ord1.order.paymentUniqueId ?? 'PAY-'), true)
    assert.equal(fullStr.includes('Biodata Peserta'), true)
    assert.equal(fullStr.includes('Budi QRIS'), true)
    assert.equal(fullStr.includes('&apos;=Budi Injection'), true) // Formula-injection escaped cleanly in OOXML!
    assert.equal(fullStr.includes('Budi QRIS GoPay'), true)
    assert.equal(fullStr.includes(ord1.order.bookingCode), true)
  })

  it('14. Blocks concurrent 4-adult-ticket over-quota races, reduces wave slots immediately on hold, & enforces closed-time behavior safely', async () => {
    const store = createTicketStore()
    const t0 = Date.parse('2026-12-05T21:15:00+07:00') // Early Bird I active (waveQuota = 25)
    const make4Adults = (groupIdx: number) => ({
      idempotencyKey: `GROUP4-${groupIdx}`,
      buyer: {
        fullName: `Buyer ${groupIdx}`,
        email: `buyer${groupIdx}@test.id`,
        phone: `081255500${String(groupIdx).padStart(3, '0')}`,
      },
      participants: Array.from({ length: 4 }, (_, pIdx) => ({
        fullName: `Runner ${groupIdx}-${pIdx}`,
        bibName: `RUN${groupIdx}${pIdx}`,
        categoryId: 'funrun' as const,
        email: `r-${groupIdx}-${pIdx}@test.id`,
        phone: `0813555${String(groupIdx * 10 + pIdx).padStart(5, '0')}`,
        gender: 'Laki-laki' as const,
        birthDate: '1994-06-15',
        bloodType: 'O',
        jerseySize: 'L',
        emergencyName: `Wali ${groupIdx}`,
        emergencyPhone: '081200009999',
      })),
    })

    // 1. Create 1 hold that will later expire after 10m (2 tickets) + 5 confirmed groups (20 tickets -> 5 left in Early Bird I)
    const willExpire = await store.reserveOrder(
      {
        idempotencyKey: 'EXPIRE-FIRST',
        buyer: { fullName: 'Late Buyer', email: 'late@test.id', phone: '081244440000' },
        participants: Array.from({ length: 2 }, (_, idx) => ({
          fullName: `Late ${idx}`,
          bibName: `LATE${idx}`,
          categoryId: 'funrun' as const,
          email: `late-${idx}@test.id`,
          phone: `0813444400${idx}0`,
          gender: 'Laki-laki' as const,
          birthDate: '1995-01-01',
          bloodType: 'O',
          jerseySize: 'M',
          emergencyName: 'Wali Late',
          emergencyPhone: '081244440000',
        })),
      },
      t0,
    )
    assert.equal(willExpire.ok, true)

    // Verify immediate slot reduction during active hold (25 - 2 = 23 available, 2 reserved)
    const midState = await store.getPublicState(t0 + 1000)
    const midEb1 = midState.tiers.find((t) => t.id === 'war-ticket')
    assert.equal(midEb1?.waveAvailableCount, 23)
    assert.equal(midEb1?.waveReservedCount, 2)

    // After 11 minutes, willExpire expires, then 5 groups x 4 adult tickets lock & upload proof (= 20 confirmed, leaving 5 of 25)
    const t11 = t0 + 11 * 60_000
    for (let g = 1; g <= 5; g++) {
      const r = await store.reserveOrder(make4Adults(g), t11)
      assert.equal(r.ok, true)
      if (!r.ok) throw new Error('expected group hold ok')
      const up = await store.submitPaymentProof(
        {
          orderId: r.order.orderId,
          bookingCode: r.order.bookingCode,
          paymentUniqueId: r.order.paymentUniqueId,
          senderName: `Sender ${g}`,
          imageBuffer: VALID_PNG,
        },
        t11 + 1000,
      )
      assert.equal(up.ok, true)
    }

    const beforeRace = await store.getPublicState(t11 + 2000)
    const eb1BeforeRace = beforeRace.tiers.find((t) => t.id === 'war-ticket')
    assert.equal(eb1BeforeRace?.waveConfirmedCount, 20)
    assert.equal(eb1BeforeRace?.waveAvailableCount, 5)

    // 2. Race 10 buyers simultaneously EACH asking for 4 adult tickets when only 5 remain!
    const raceResults = await Promise.all(
      Array.from({ length: 10 }, (_, idx) => store.reserveOrder(make4Adults(100 + idx), t11 + 3000)),
    )
    const raceWinners = raceResults.filter((r) => r.ok)
    const raceLosers = raceResults.filter((r) => !r.ok)
    assert.equal(raceWinners.length, 1) // Strictly 1 winner (4 seats), leaving 1 slot, NEVER 8!
    assert.equal(raceLosers.length, 9)
    for (const loser of raceLosers) {
      assert.equal(loser.ok, false)
      if (!loser.ok) assert.equal(loser.code, 'HELD_BY_OTHERS')
    }

    const winner = raceWinners[0]!
    if (!winner.ok) throw new Error('expected winner')
    const afterRaceState = await store.getPublicState(t11 + 4000)
    const eb1AfterRace = afterRaceState.tiers.find((t) => t.id === 'war-ticket')
    assert.equal(eb1AfterRace?.waveReservedCount, 4)
    assert.equal(eb1AfterRace?.waveAvailableCount, 1)

    // 2b. While sales are STILL OPEN (and funrun category total is 24/427), expired hold (2 tickets) MUST NOT bypass waveQuota=25!
    if (!willExpire.ok) throw new Error('expected willExpire')
    const expiredWaveCapBlocked = await store.submitPaymentProof(
      {
        orderId: willExpire.order.orderId,
        bookingCode: willExpire.order.bookingCode,
        paymentUniqueId: willExpire.order.paymentUniqueId,
        senderName: 'Late Wave Exceeder',
        imageBuffer: VALID_PNG,
      },
      t11 + 4500,
    )
    assert.equal(expiredWaveCapBlocked.ok, false)
    if (!expiredWaveCapBlocked.ok) {
      assert.equal(expiredWaveCapBlocked.status, 409)
    }

    // 3. Admin suddenly triggers Closed Time!
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'closed' })

    // 3a. Buyer still on Step 1 filling biodata is REJECTED with 403 SALES_CLOSED on submit
    const lateCheckoutWhileClosed = await store.reserveOrder(make4Adults(999), t11 + 5000)
    assert.equal(lateCheckoutWhileClosed.ok, false)
    if (!lateCheckoutWhileClosed.ok) {
      assert.equal(lateCheckoutWhileClosed.status, 403)
      assert.equal(lateCheckoutWhileClosed.code, 'SALES_CLOSED')
    }

    // 3b. Active winner who ALREADY locked 4 tickets BEFORE Closed Time CAN still upload proof within their 10m hold!
    const winnerProofDuringClose = await store.submitPaymentProof(
      {
        orderId: winner.order.orderId,
        bookingCode: winner.order.bookingCode,
        paymentUniqueId: winner.order.paymentUniqueId,
        senderName: 'Winner Before Close',
        imageBuffer: VALID_PNG,
      },
      t11 + 6000,
    )
    assert.equal(winnerProofDuringClose.ok, true)

    // 3c. Expired hold (willExpire, whose 10m timer already elapsed) is REJECTED after Closed Time (and cannot exceed waveQuota)
    if (!willExpire.ok) throw new Error('expected willExpire')
    const expiredGraceAfterClose = await store.submitPaymentProof(
      {
        orderId: willExpire.order.orderId,
        bookingCode: willExpire.order.bookingCode,
        paymentUniqueId: willExpire.order.paymentUniqueId,
        senderName: 'Late Resurrector',
        imageBuffer: VALID_PNG,
      },
      t11 + 7000,
    )
    assert.equal(expiredGraceAfterClose.ok, false)
    if (!expiredGraceAfterClose.ok) {
      assert.equal(expiredGraceAfterClose.status, 409)
      assert.equal(expiredGraceAfterClose.code, 'SALES_CLOSED')
    }
  })
})
