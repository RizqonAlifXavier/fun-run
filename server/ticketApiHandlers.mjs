import { processAdminSessionCheck } from './adminAuthCore.mjs'
import { checkRateLimit, getClientIp, verifySameOriginRequest } from './securityGuard.mjs'
import { getSharedTicketStore } from './ticketStoreCore.mjs'

const NO_STORE = { 'Cache-Control': 'no-store' }
const MAX_BASE64_CHARS = 780_000 // ~585 KB decoded; store enforces exact 512 KB after decoding

function json(payload, status = 200, extraHeaders = {}) {
  return Response.json(payload, { status, headers: { ...NO_STORE, ...extraHeaders } })
}

function headersToObject(headers) {
  const out = {}
  if (headers && typeof headers.forEach === 'function') {
    headers.forEach((value, key) => {
      out[key.toLowerCase()] = value
    })
  }
  return out
}

async function readJsonRequest(request) {
  const contentType = String(request.headers.get('content-type') ?? '').toLowerCase()
  if (!contentType.includes('application/json')) {
    return { error: json({ ok: false, error: 'Content-Type harus application/json.' }, 415) }
  }
  try {
    const body = await request.json()
    return { body: body && typeof body === 'object' ? body : {} }
  } catch {
    return { error: json({ ok: false, error: 'Payload JSON tidak valid.' }, 400) }
  }
}

function rateLimited(bucket, request, max, windowMs) {
  const ip = getClientIp(request.headers)
  const limit = checkRateLimit(bucket, ip, max, windowMs)
  if (limit.allowed) return null
  return json(
    { ok: false, error: `Terlalu banyak permintaan. Coba lagi dalam ${limit.retryAfterSec} detik.` },
    429,
    { 'Retry-After': String(limit.retryAfterSec) },
  )
}

function parseBase64ProofBody(rawBase64) {
  const cleaned = typeof rawBase64 === 'string' ? rawBase64.replace(/^data:[^;]+;base64,/, '') : ''
  if (!cleaned) {
    return { error: json({ ok: false, error: 'File bukti pembayaran belum dipilih.' }, 400) }
  }
  if (cleaned.length > MAX_BASE64_CHARS) {
    return { error: json({ ok: false, error: 'Ukuran gambar bukti bayar maksimal 512 KB.' }, 413) }
  }
  return { buffer: Buffer.from(cleaned, 'base64') }
}

async function requirePersistentStorageOnVercel(store, env) {
  if (env.VERCEL !== '1') return null
  const state = await store.getPublicState()
  if (state.storageMode === 'supabase') return null
  return json(
    {
      ok: false,
      code: 'STORAGE_NOT_CONFIGURED',
      error:
        'Penyimpanan server (Supabase) belum dikonfigurasi pada Environment Variables Vercel.',
    },
    503,
  )
}

/** GET /api/tickets — live quota, tiers, payment info, and optional 1-box order lookup. */
export async function handleTicketsGet(request, env = process.env) {
  const store = getSharedTicketStore(env)
  const url = new URL(request.url)
  const lookup = (url.searchParams.get('lookup') ?? '').trim()

  const state = await store.getPublicState()
  if (lookup) {
    // 120 req / 10 min per IP comfortably accommodates 20s WAITING_VERIFICATION auto-polling
    const limited = rateLimited('tickets-lookup', request, 120, 10 * 60 * 1000)
    if (limited) return limited
    const orders = await store.lookupPublicOrders(lookup)
    return json({ ok: true, ...state, orders }, 200, { 'Cache-Control': 'private, no-store' })
  }

  // Edge micro-cache (2s) di Vercel CDN menyerap lonjakan hit /api/tickets tanpa menyajikan data basi lintas pergantian jadwal 00:00 WIB
  const cacheHeader = env.VERCEL === '1' ? 'public, max-age=0, s-maxage=2' : 'no-store'
  return Response.json(
    { ok: true, serverNowMs: Date.now(), ...state },
    { status: 200, headers: { 'Cache-Control': cacheHeader } },
  )
}

/** POST /api/tickets — checkout (seat lock), upload_proof, cancel_hold, resend_eticket, waitlist. */
export async function handleTicketsPost(request, env = process.env) {
  const originCheck = verifySameOriginRequest(request.headers, env)
  if (!originCheck.ok) return json({ ok: false, error: originCheck.error }, 403)

  const parsed = await readJsonRequest(request)
  if (parsed.error) return parsed.error
  const body = parsed.body
  const store = getSharedTicketStore(env)
  const action = typeof body.action === 'string' ? body.action : ''

  // Serverless RAM is ephemeral across invocations: refuse ALL stateful writes on Vercel without Supabase
  const noStorage = await requirePersistentStorageOnVercel(store, env)
  if (noStorage) return noStorage

  if (action === 'check_voucher') {
    const limited = rateLimited('tickets-voucher-check', request, 25, 10 * 60 * 1000)
    if (limited) return limited
    const result = await store.checkEb1VoucherCode(body.promoCode)
    if (result.ok) {
      return json({ ok: true, promoCode: result.promoCode, price: result.price, label: result.label })
    }
    return json({ ok: false, code: result.code, error: result.error }, result.status)
  }

  if (action === 'checkout') {
    const limited = rateLimited('tickets-checkout', request, 20, 10 * 60 * 1000)
    if (limited) return limited

    const result = await store.reserveOrder({
      idempotencyKey: body.idempotencyKey,
      preferredMethod: body.preferredMethod,
      expectedTierId: body.expectedTierId,
      expectedTotalAmount: body.expectedTotalAmount,
      promoCode: body.promoCode,
      buyer: body.buyer,
      participants: body.participants,
    })
    if (result.ok) {
      return json({
        ok: true,
        resumed: Boolean(result.resumed),
        order: result.order,
        holdSecret: result.holdSecret,
      })
    }
    return json(
      {
        ok: false,
        code: result.code,
        error: result.error,
        existingOrder: result.existingOrder,
        earliestExpiryAt: result.earliestExpiryAt,
      },
      result.status,
    )
  }

  if (action === 'apply_voucher') {
    const limited = rateLimited('tickets-voucher-apply', request, 12, 10 * 60 * 1000)
    if (limited) return limited
    const result = await store.applyEb1VoucherToOrder({
      orderId: body.orderId,
      bookingCode: body.bookingCode,
      promoCode: body.promoCode,
    })
    if (result.ok) return json({ ok: true, order: result.order })
    return json({ ok: false, code: result.code, error: result.error }, result.status)
  }

  if (action === 'upload_proof') {
    const limited = rateLimited('tickets-proof', request, 8, 10 * 60 * 1000)
    if (limited) return limited

    const parsedImg = parseBase64ProofBody(body.fileBase64)
    if (parsedImg.error) return parsedImg.error
    const result = await store.submitPaymentProof({
      orderId: body.orderId,
      bookingCode: body.bookingCode,
      paymentMethod: body.paymentMethod,
      paymentUniqueId: body.paymentUniqueId,
      senderName: body.senderName,
      note: body.note,
      imageBuffer: parsedImg.buffer,
    })
    if (result.ok) return json({ ok: true, order: result.order })
    return json({ ok: false, code: result.code, error: result.error }, result.status)
  }

  if (action === 'claim_giveaway') {
    const limited = rateLimited('tickets-giveaway', request, 10, 10 * 60 * 1000)
    if (limited) return limited
    const result = await store.claimGiveawayCode({
      orderId: body.orderId,
      bookingCode: body.bookingCode,
      promoCode: body.promoCode,
      senderName: body.senderName,
    })
    if (result.ok) return json({ ok: true, order: result.order })
    return json({ ok: false, code: result.code, error: result.error }, result.status)
  }

  if (action === 'cancel_hold') {
    const limited = rateLimited('tickets-cancel', request, 20, 10 * 60 * 1000)
    if (limited) return limited
    const result = await store.cancelOrderHold({
      orderId: body.orderId,
      bookingCode: body.bookingCode,
      holdSecret: body.holdSecret,
    })
    if (result.ok) return json({ ok: true })
    return json({ ok: false, error: result.error }, result.status)
  }

  if (action === 'resend_eticket') {
    const limited = rateLimited('tickets-resend', request, 12, 10 * 60 * 1000)
    if (limited) return limited
    const orderIdKey = typeof body.orderId === 'string' ? body.orderId.trim() : 'unknown'
    const orderLimit = checkRateLimit('tickets-resend-order', orderIdKey, 4, 15 * 60 * 1000)
    if (!orderLimit.allowed) {
      return json(
        {
          ok: false,
          error: `Batas kirim ulang email tercapai. Coba lagi dalam ${orderLimit.retryAfterSec} detik.`,
        },
        429,
        { 'Retry-After': String(orderLimit.retryAfterSec) },
      )
    }
    const result = await store.resendPublicPaidETicket(
      body.orderId,
      body.bookingCode,
      headersToObject(request.headers),
    )
    if (result.ok) return json({ ok: true, order: result.order, message: result.message })
    return json({ ok: false, error: result.error }, result.status)
  }

  if (action === 'waitlist') {
    const limited = rateLimited('tickets-waitlist', request, 10, 10 * 60 * 1000)
    if (limited) return limited
    const result = await store.addWaitlist({
      name: body.name,
      email: body.email,
      phone: body.phone,
      categoryId: body.categoryId,
    })
    if (result.ok) return json({ ok: true, entry: result.entry })
    return json({ ok: false, error: result.error }, result.status)
  }

  return json({ ok: false, error: 'Aksi tidak dikenali.' }, 400)
}

function requireAdmin(request, env) {
  const session = processAdminSessionCheck(env, { headers: request.headers })
  if (!session.payload.authenticated) {
    return json({ ok: false, authenticated: false, error: 'Sesi Admin tidak valid. Silakan login kembali.' }, 401)
  }
  return null
}

/** GET /api/admin-orders — admin snapshot, or `?proofOrderId=` streams the private proof image. */
export async function handleAdminOrdersGet(request, env = process.env) {
  const denied = requireAdmin(request, env)
  if (denied) return denied

  const store = getSharedTicketStore(env)
  const url = new URL(request.url)
  const proofOrderId = (url.searchParams.get('proofOrderId') ?? '').trim()

  if (proofOrderId) {
    const proof = await store.getProofImage(proofOrderId)
    if (!proof.ok) return json({ ok: false, error: proof.error }, proof.status)
    return new Response(proof.data, {
      status: 200,
      headers: {
        'Content-Type': proof.mimeType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      },
    })
  }

  const snapshot = await store.getAdminSnapshot()
  return json({ ok: true, ...snapshot })
}

/** POST /api/admin-orders — approve, reject, resend_email, update_quota, save_tiers, set_sales_mode. */
export async function handleAdminOrdersPost(request, env = process.env) {
  const originCheck = verifySameOriginRequest(request.headers, env)
  if (!originCheck.ok) return json({ ok: false, error: originCheck.error }, 403)
  const denied = requireAdmin(request, env)
  if (denied) return denied

  const parsed = await readJsonRequest(request)
  if (parsed.error) return parsed.error
  const body = parsed.body
  const store = getSharedTicketStore(env)
  const action = typeof body.action === 'string' ? body.action : ''
  const originHeaders = headersToObject(request.headers)

  const noStorage = await requirePersistentStorageOnVercel(store, env)
  if (noStorage) return noStorage

  if (action === 'approve' || action === 'reject') {
    const result = await store.adminReviewOrder({
      orderId: body.orderId,
      decision: action === 'approve' ? 'APPROVE' : 'REJECT',
      reason: body.reason,
      originHeaders,
    })
    if (result.ok) return json({ ok: true, order: result.order })
    return json({ ok: false, code: result.code, error: result.error }, result.status)
  }

  if (action === 'attach_proof') {
    const parsedImg = parseBase64ProofBody(body.fileBase64)
    if (parsedImg.error) return parsedImg.error
    const result = await store.adminAttachPaymentProof({
      orderId: body.orderId,
      senderName: body.senderName,
      note: body.note,
      approveImmediately: Boolean(body.approveImmediately),
      imageBuffer: parsedImg.buffer,
      originHeaders,
    })
    if (result.ok) return json({ ok: true, approved: Boolean(result.approved), order: result.order })
    return json({ ok: false, code: result.code, error: result.error, order: result.order }, result.status)
  }

  if (action === 'claim_giveaway') {
    const limited = rateLimited('tickets-giveaway', request, 10, 10 * 60 * 1000)
    if (limited) return limited
    const result = await store.claimGiveawayCode({
      orderId: body.orderId,
      bookingCode: body.bookingCode,
      promoCode: body.promoCode,
      senderName: body.senderName,
    })
    if (result.ok) return json({ ok: true, order: result.order })
    return json({ ok: false, code: result.code, error: result.error }, result.status)
  }

  if (action === 'resend_email') {
    const result = await store.resendApprovedETicket(body.orderId, body.email, originHeaders)
    if (result.ok) return json({ ok: true, order: result.order, message: result.message })
    return json({ ok: false, error: result.error }, result.status)
  }

  if (action === 'update_quota') {
    const quota = Number(body.quota)
    if (!Number.isFinite(quota) || quota < 0 || quota > 5000) {
      return json({ ok: false, error: 'Kuota harus berupa angka 0 sampai 5000.' }, 400)
    }
    const result = await store.adminUpdateConfig({
      action: 'update_quota',
      categoryId: body.categoryId === 'kiddash' ? 'kiddash' : 'funrun',
      quota,
    })
    return json(
      { ok: result.ok, error: result.error },
      result.ok ? 200 : result.status || 400,
    )
  }

  if (action === 'update_category_schedule') {
    const result = await store.adminUpdateConfig({
      action: 'update_category_schedule',
      categoryId: body.categoryId === 'kiddash' ? 'kiddash' : 'funrun',
      salesMode: body.salesMode,
      openAt: body.openAt,
      closeAt: body.closeAt,
    })
    return json(
      { ok: result.ok, error: result.error },
      result.ok ? 200 : result.status || 400,
    )
  }

  if (action === 'save_tiers') {
    if (!Array.isArray(body.tiers) || body.tiers.length !== 5) {
      return json(
        {
          ok: false,
          error:
            'Daftar gelombang harga harus tepat 5 gelombang resmi (Early Bird I, Early Bird II, Presales, Normal, Gelombang Tambahan).',
        },
        400,
      )
    }
    const result = await store.adminUpdateConfig({ action: 'save_tiers', tiers: body.tiers })
    return json(
      { ok: result.ok, error: result.error },
      result.ok ? 200 : result.status || 400,
    )
  }

  if (action === 'set_sales_mode') {
    const result = await store.adminUpdateConfig({
      action: 'set_sales_mode',
      salesMode: body.salesMode,
    })
    return json(
      { ok: result.ok, error: result.error },
      result.ok ? 200 : result.status || 400,
    )
  }

  return json({ ok: false, error: 'Aksi tidak dikenali.' }, 400)
}
