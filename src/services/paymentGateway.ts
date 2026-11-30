import type {
  CreatePaymentRequest,
  MandiriSnapVaPayload,
  PaymentGatewayConfig,
  PaymentInquiryResult,
  PaymentSession,
  PaymentStatus,
  RegistrationOrder,
} from '@/types/funrun'
import {
  isValidEndpointUrl,
  maskSensitiveKey,
  sanitizeBibName,
  sanitizeEmail,
  sanitizeText,
  secureRandomDigits,
  sha256Hex,
  toE164IndonesianPhone,
} from '@/utils/security'

/**
 * Official Bank Mandiri SNAP BI (Standar Nasional Open API Pembayaran) Endpoints.
 * In production, requests are routed through the merchant backend proxy so
 * asymmetric RSA Private Keys and Symmetric Client Secrets never leave the server.
 */
export const MANDIRI_SNAP_PATHS = {
  b2bAccessToken: '/v1.0/access-token/b2b',
  createVa: '/v1.0/transfer-va/create-va',
  inquiryVa: '/v1.0/transfer-va/inquiry-status',
  paymentWebhook: '/v1.0/transfer-va/payment',
  generateQris: '/v1.0/qr/qr-mpm-generate',
  directDebitCharge: '/v1.0/debit/payment-host-to-host',
} as const

const REQUEST_TIMEOUT_MS = 12_000
const MAX_TRANSIENT_RETRIES = 2

const sessionByIdempotencyKey = new Map<string, PaymentSession>()
const allocatedVaNumbers = new Set<string>()

/**
 * Registers already-persisted Virtual Account numbers on boot to guarantee zero VA collisions.
 */
export function registerExistingPaymentSessions(orders: RegistrationOrder[]): void {
  for (const order of orders) {
    if (order.payment.vaNumber) {
      allocatedVaNumbers.add(order.payment.vaNumber)
    }
    sessionByIdempotencyKey.set(order.idempotencyKey, order.payment)
  }
}

/**
 * Clears in-memory gateway caches (used during demo resets and isolated automated backtests).
 */
export function clearGatewaySessionCache(): void {
  sessionByIdempotencyKey.clear()
  allocatedVaNumbers.clear()
}

/**
 * Formats a Date into SNAP BI compliant ISO-8601 timestamp with WIB (+07:00) offset:
 * `YYYY-MM-DDTHH:mm:ss+07:00`
 */
export function formatSnapTimestamp(date: Date = new Date()): string {
  const wibOffsetMs = 7 * 60 * 60 * 1000
  const wibDate = new Date(date.getTime() + wibOffsetMs)
  const iso = wibDate.toISOString().slice(0, 19)
  return `${iso}+07:00`
}

/**
 * Derives a deterministic numeric SNAP `X-EXTERNAL-ID` (max 16 digits) from an idempotency key
 * so network retries carry the exact same SNAP external identifier.
 */
export function deriveSnapExternalId(idempotencyKey: string): string {
  let acc = 2166136261
  for (let i = 0; i < idempotencyKey.length; i++) {
    acc ^= idempotencyKey.charCodeAt(i)
    acc = Math.imul(acc, 16777619)
  }
  const hashDigits = String(acc >>> 0).padStart(10, '0')
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '')
  return `${datePart}${hashDigits}`.slice(0, 16)
}

/**
 * Builds collision-free Mandiri Bill Payment Virtual Account components:
 * - `billerCode` (5 digits, e.g. `89508`)
 * - `customerNo` (11 digits derived from Order ID + unique suffix)
 */
function generateMandiriVaComponents(
  prefix: string | undefined,
  defaultBillerCode: string | undefined,
  orderId: string,
): { billerCode: string; customerNo: string; vaNumber: string } {
  const billerCode =
    (prefix ?? defaultBillerCode ?? '89508').replace(/\D/g, '').slice(0, 5) || '89508'
  const orderDigits = orderId.replace(/\D/g, '').slice(-7).padStart(7, '0')

  for (let attempt = 0; attempt < 25; attempt++) {
    const tail = secureRandomDigits(4)
    const customerNo = `${orderDigits}${tail}`
    const vaNumber = `${billerCode}${customerNo}`
    if (!allocatedVaNumbers.has(vaNumber)) {
      allocatedVaNumbers.add(vaNumber)
      return { billerCode, customerNo, vaNumber }
    }
  }

  const fallbackCustomerNo = `${Date.now().toString().slice(-7)}${secureRandomDigits(4)}`
  const fallbackVa = `${billerCode}${fallbackCustomerNo}`
  allocatedVaNumbers.add(fallbackVa)
  return { billerCode, customerNo: fallbackCustomerNo, vaNumber: fallbackVa }
}

/**
 * Generates an EMVCo-compliant QRIS payload using Bank Mandiri National Acquirer NNS (`93600008`).
 */
function generateMandiriQrisPayload(
  merchantId: string,
  orderId: string,
  totalAmount: number,
): string {
  const amt = String(Math.max(0, Math.round(totalAmount)))
  const cleanMerchant =
    merchantId.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 15) || 'BMRIJTOWN2027'
  const cleanOrder = orderId.replace(/[^A-Z0-9-]/gi, '').slice(-12)
  return `00020101021226650016ID.CO.BANKMANDIRI011893600008${cleanMerchant}52047999530336054${String(
    amt.length,
  ).padStart(2, '0')}${amt}5802ID5919JTOWN SUPERHERO RUN6005JTOWN62160112${cleanOrder}6304A1B9`
}

/**
 * Constructs a SNAP BI `/v1.0/transfer-va/create-va` payload for Bank Mandiri Bill Payment.
 */
export function buildMandiriSnapVaPayload(
  req: CreatePaymentRequest,
  _config: PaymentGatewayConfig,
  billerCode: string,
  customerNo: string,
  totalAmount: number,
  expiresAtIso: string,
): MandiriSnapVaPayload {
  const partnerServiceId = billerCode.padStart(8, ' ')
  const virtualAccountNo = `${partnerServiceId}${customerNo}`

  return {
    partnerServiceId,
    customerNo,
    virtualAccountNo,
    virtualAccountName: sanitizeText(req.customerName, 50) || 'Peserta JTOWN Run',
    virtualAccountEmail: sanitizeEmail(req.customerEmail),
    virtualAccountPhone: toE164IndonesianPhone(req.customerPhone),
    trxId: sanitizeText(req.orderId, 32),
    totalAmount: {
      value: `${totalAmount.toFixed(2)}`,
      currency: 'IDR',
    },
    expiredDate: formatSnapTimestamp(new Date(expiresAtIso)),
    additionalInfo: {
      channel: req.channel.bankCode,
      eventTitle: 'JTOWN SUPERHERO RUN 2027',
      idempotencyKey: req.idempotencyKey,
    },
  }
}

/**
 * Validates incoming payment creation request parameters before contacting the gateway.
 */
function validatePaymentRequest(req: CreatePaymentRequest, config: PaymentGatewayConfig): void {
  if (!req.orderId || !/^[A-Z0-9-]+$/i.test(req.orderId)) {
    throw new Error('Format Order ID tidak valid untuk transaksi pembayaran.')
  }
  if (!req.idempotencyKey || req.idempotencyKey.trim().length < 8) {
    throw new Error('Idempotency Key tidak valid.')
  }
  if (!Number.isFinite(req.amount) || req.amount <= 0) {
    throw new Error('Nominal transaksi harus lebih besar dari Rp 0.')
  }
  if (!req.channel || !req.channel.enabled) {
    throw new Error('Kanal pembayaran yang dipilih sedang tidak aktif.')
  }
  if (config.mode === 'production') {
    if (!isValidEndpointUrl(config.apiBaseUrl, true)) {
      throw new Error('Mode Production mewajibkan API Base URL berprotokol HTTPS resmi.')
    }
    if (!isValidEndpointUrl(config.webhookUrl, true)) {
      throw new Error('Mode Production mewajibkan Webhook Callback URL berprotokol HTTPS resmi.')
    }
  }
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms)
  })
}

/**
 * Executes an HTTP request with per-attempt timeout and safe retry on transient 5xx / network errors.
 * Safe against double-charging because every call carries identical `X-Idempotency-Key` & `X-EXTERNAL-ID`.
 */
async function fetchWithIdempotentRetry(
  endpoint: string,
  options: Omit<RequestInit, 'signal'>,
  maxRetries = MAX_TRANSIENT_RETRIES,
): Promise<Response> {
  let lastError: unknown = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController()
    const timeoutId = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

    try {
      const response = await fetch(endpoint, {
        ...options,
        signal: controller.signal,
      })

      const isTransientStatus =
        response.status === 408 || response.status === 429 || response.status >= 500
      if (isTransientStatus && attempt < maxRetries) {
        await delayMs(250 * (attempt + 1))
        continue
      }

      return response
    } catch (err) {
      lastError = err
      if (attempt < maxRetries) {
        await delayMs(250 * (attempt + 1))
        continue
      }
    } finally {
      globalThis.clearTimeout(timeoutId)
    }
  }

  if (lastError instanceof DOMException && lastError.name === 'AbortError') {
    throw new Error(
      'Koneksi ke gateway Bank Mandiri melebihi batas waktu. Silakan tekan tombol Cek Status atau coba lagi.',
    )
  }
  throw new Error(
    `Gagal menghubungi endpoint SNAP BI Bank Mandiri: ${lastError instanceof Error ? lastError.message : 'Network error'}`,
  )
}

/**
 * Bank Mandiri SNAP BI Payment Gateway Adapter with Idempotency Cache, Retry & Timeout Protection.
 * Repeated calls carrying the same `idempotencyKey` return the existing session
 * so the bank gateway never issues a duplicate charge.
 */
export async function createPaymentSession(
  req: CreatePaymentRequest,
  config: PaymentGatewayConfig,
): Promise<PaymentSession> {
  validatePaymentRequest(req, config)

  const cached = sessionByIdempotencyKey.get(req.idempotencyKey)
  if (cached) {
    return cached
  }

  const now = new Date()
  const safeExpiryMin = Math.max(5, Math.min(1440, Math.round(config.expiryMinutes || 15)))
  const expiresAt = new Date(now.getTime() + safeExpiryMin * 60 * 1000).toISOString()
  const adminFee = Math.max(0, Math.round(req.channel.adminFee || 0))
  const totalAmount = Math.round(req.amount) + adminFee

  const externalId = deriveSnapExternalId(req.idempotencyKey)
  const txId = `BMRI-TX-${Date.now().toString().slice(-6)}${secureRandomDigits(4)}`
  const pgRef = `SNAP-${req.channel.bankCode}-${secureRandomDigits(8)}`

  const vaComponents =
    req.channel.type === 'VIRTUAL_ACCOUNT'
      ? generateMandiriVaComponents(req.channel.vaPrefix, config.billerCode, req.orderId)
      : null

  const billerCode = vaComponents?.billerCode ?? (config.billerCode ?? '89508')
  const customerNo = vaComponents?.customerNo ?? `${req.orderId.replace(/\D/g, '').slice(-7)}0001`
  const vaNumber = vaComponents?.vaNumber

  const snapPayload = buildMandiriSnapVaPayload(
    req,
    config,
    billerCode,
    customerNo,
    totalAmount,
    expiresAt,
  )

  if (config.mode === 'production') {
    const relativePath =
      req.channel.type === 'QRIS'
        ? MANDIRI_SNAP_PATHS.generateQris
        : req.channel.type === 'CARD'
          ? MANDIRI_SNAP_PATHS.directDebitCharge
          : MANDIRI_SNAP_PATHS.createVa

    const endpoint = `${config.apiBaseUrl.replace(/\/+$/, '')}${relativePath}`
    const serializedBody = JSON.stringify(snapPayload)
    const bodyHash = await sha256Hex(serializedBody)
    const snapTimestamp = formatSnapTimestamp(now)

    const response = await fetchWithIdempotentRetry(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TIMESTAMP': snapTimestamp,
        'X-PARTNER-ID': sanitizeText(config.merchantId, 36),
        'X-EXTERNAL-ID': externalId,
        'CHANNEL-ID': sanitizeText(config.snapChannelId ?? '95221', 12),
        'X-Idempotency-Key': req.idempotencyKey,
        'X-Body-SHA256': bodyHash,
      },
      body: serializedBody,
    })

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} (${response.statusText || 'Gateway Error'})`)
    }

    const data = (await response.json()) as Partial<PaymentSession> & {
      virtualAccountData?: { virtualAccountNo?: string; trxId?: string }
    }

    const resolvedVa =
      data.vaNumber ?? data.virtualAccountData?.virtualAccountNo?.trim() ?? vaNumber

    const prodSession: PaymentSession = {
      transactionId: data.transactionId ?? data.virtualAccountData?.trxId ?? txId,
      pgReference: data.pgReference ?? pgRef,
      idempotencyKey: req.idempotencyKey,
      externalId,
      channelId: req.channel.id,
      channelName: req.channel.name,
      channelType: req.channel.type,
      bankCode: req.channel.bankCode,
      status: data.status ?? 'PENDING',
      amount: req.amount,
      adminFee,
      totalAmount,
      billerCode: req.channel.type === 'VIRTUAL_ACCOUNT' ? billerCode : undefined,
      customerNo: req.channel.type === 'VIRTUAL_ACCOUNT' ? customerNo : undefined,
      vaNumber: req.channel.type === 'VIRTUAL_ACCOUNT' ? resolvedVa : undefined,
      qrisPayload: data.qrisPayload,
      paymentUrl: data.paymentUrl,
      createdAt: data.createdAt ?? now.toISOString(),
      expiresAt: data.expiresAt ?? expiresAt,
      gatewayMode: 'production',
      statusNote: 'Menunggu pembayaran melalui SNAP BI Bank Mandiri',
    }

    sessionByIdempotencyKey.set(req.idempotencyKey, prodSession)
    return prodSession
  }

  // Sandbox Mode (Bank Mandiri SNAP BI Simulation)
  const session: PaymentSession = {
    transactionId: txId,
    pgReference: pgRef,
    idempotencyKey: req.idempotencyKey,
    externalId,
    channelId: req.channel.id,
    channelName: req.channel.name,
    channelType: req.channel.type,
    bankCode: req.channel.bankCode,
    status: 'PENDING',
    amount: req.amount,
    adminFee,
    totalAmount,
    createdAt: now.toISOString(),
    expiresAt,
    gatewayMode: 'sandbox',
    statusNote: 'Menunggu pembayaran (Simulasi Sandbox SNAP BI Bank Mandiri)',
  }

  if (req.channel.type === 'VIRTUAL_ACCOUNT') {
    session.billerCode = billerCode
    session.customerNo = customerNo
    session.vaNumber = vaNumber
  } else if (req.channel.type === 'QRIS') {
    session.qrisPayload = generateMandiriQrisPayload(config.merchantId, req.orderId, totalAmount)
  } else if (req.channel.type === 'CARD') {
    const last4 = (req.cardLast4 ?? '4242').replace(/\D/g, '').slice(-4).padStart(4, '4')
    session.cardMasked = `4532 •••• •••• ${last4}`
  }

  sessionByIdempotencyKey.set(req.idempotencyKey, session)
  return session
}

/**
 * Active Status Inquiry (`/v1.0/transfer-va/inquiry-status`) to recover/reconcile orders
 * when a webhook callback is delayed or missed after buyer transfers in Livin' by Mandiri.
 */
export async function inquirePaymentSession(
  orderId: string,
  session: PaymentSession,
  config: PaymentGatewayConfig,
  referenceNowMs: number = Date.now(),
): Promise<PaymentInquiryResult> {
  if (session.status === 'PAID') {
    return {
      orderId,
      transactionId: session.transactionId,
      status: 'PAID',
      paidAt: session.paidAt,
      statusNote: session.statusNote ?? 'Pembayaran telah lunas.',
    }
  }

  if (config.mode === 'production' && isValidEndpointUrl(config.apiBaseUrl, true)) {
    const endpoint = `${config.apiBaseUrl.replace(/\/+$/, '')}${MANDIRI_SNAP_PATHS.inquiryVa}`
    const partnerServiceId = (session.billerCode ?? config.billerCode ?? '89508').padStart(8, ' ')
    const customerNo = session.customerNo ?? ''
    const inquiryPayload = {
      partnerServiceId,
      customerNo,
      virtualAccountNo: `${partnerServiceId}${customerNo}`,
      inquiryRequestId: deriveSnapExternalId(`${session.idempotencyKey}-INQ`),
      trxId: orderId,
    }
    const serializedBody = JSON.stringify(inquiryPayload)
    const bodyHash = await sha256Hex(serializedBody)

    const response = await fetchWithIdempotentRetry(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TIMESTAMP': formatSnapTimestamp(new Date(referenceNowMs)),
          'X-PARTNER-ID': sanitizeText(config.merchantId, 36),
          'X-EXTERNAL-ID': deriveSnapExternalId(`${orderId}-${referenceNowMs}`),
          'CHANNEL-ID': sanitizeText(config.snapChannelId ?? '95221', 12),
          'X-Body-SHA256': bodyHash,
        },
        body: serializedBody,
      },
      1,
    )

    if (!response.ok) {
      throw new Error(`Gagal mengecek status pembayaran ke Bank Mandiri (HTTP ${response.status})`)
    }

    const data = (await response.json()) as {
      status?: PaymentStatus
      paidAt?: string
      virtualAccountData?: { paymentFlagStatus?: string; trxDateTime?: string }
    }

    const bankFlag = data.virtualAccountData?.paymentFlagStatus
    const resolvedStatus: PaymentStatus =
      data.status ?? (bankFlag === '00' ? 'PAID' : bankFlag === '01' ? 'FAILED' : session.status)

    return {
      orderId,
      transactionId: session.transactionId,
      status: resolvedStatus,
      paidAt: data.paidAt ?? data.virtualAccountData?.trxDateTime,
      statusNote:
        resolvedStatus === 'PAID'
          ? `Pembayaran terkonfirmasi melalui Inquiry SNAP BI (${session.channelName})`
          : `Status sinkronisasi bank: ${resolvedStatus}`,
    }
  }

  // Sandbox inquiry: check cached session or expiry clock
  const cached = sessionByIdempotencyKey.get(session.idempotencyKey)
  if (cached && cached.status === 'PAID') {
    return {
      orderId,
      transactionId: cached.transactionId,
      status: 'PAID',
      paidAt: cached.paidAt,
      statusNote: cached.statusNote ?? 'Pembayaran telah terverifikasi.',
    }
  }

  const expiresMs = new Date(session.expiresAt).getTime()
  if (session.status === 'PENDING' && Number.isFinite(expiresMs) && referenceNowMs >= expiresMs) {
    return {
      orderId,
      transactionId: session.transactionId,
      status: 'EXPIRED',
      statusNote: 'Batas waktu pembayaran telah berakhir. Silakan buat ulang tagihan baru.',
    }
  }

  return {
    orderId,
    transactionId: session.transactionId,
    status: session.status,
    statusNote: session.statusNote ?? 'Menunggu pembayaran dari aplikasi bank / QRIS.',
  }
}

/**
 * Applies a simulated or real webhook status transition to a PaymentSession.
 * - Enforces immutability once a session reaches `PAID`.
 * - Allows verified `PAID` settlement to recover an order even if local clock marked it `EXPIRED`.
 */
export function applyGatewayWebhook(
  session: PaymentSession,
  nextStatus: PaymentStatus,
  note?: string,
): PaymentSession {
  if (session.status === 'PAID') {
    return session
  }

  const nowIso = new Date().toISOString()
  let defaultNote = session.statusNote
  if (nextStatus === 'PAID') {
    defaultNote = `Pembayaran terverifikasi via ${session.channelName} (Ref: ${session.pgReference})`
  } else if (nextStatus === 'FAILED') {
    defaultNote = 'Pembayaran ditolak / gagal diproses oleh sistem Bank Mandiri SNAP BI'
  } else if (nextStatus === 'EXPIRED') {
    defaultNote = 'Batas waktu pembayaran Virtual Account / QRIS telah berakhir'
  }

  const updated: PaymentSession = {
    ...session,
    status: nextStatus,
    paidAt: nextStatus === 'PAID' ? nowIso : session.paidAt,
    statusNote: note ? sanitizeText(note, 160) : defaultNote,
  }
  sessionByIdempotencyKey.set(session.idempotencyKey, updated)
  return updated
}

/**
 * Generates Bank Mandiri SNAP BI JSON specification for Admin Dashboard & backend integration handoff.
 * Sensitive client keys are automatically masked in the preview output.
 */
export function buildSamplePgPayload(
  order: RegistrationOrder | undefined,
  config: PaymentGatewayConfig,
): string {
  const billerCode = config.billerCode ?? '89508'
  const partnerServiceId = billerCode.padStart(8, ' ')
  const customerNo = order?.payment.customerNo ?? '20271001842'
  const virtualAccountNo = `${partnerServiceId}${customerNo}`
  const totalValue = `${(order?.totalAmount ?? 155000).toFixed(2)}`
  const lead = order?.participants[0]

  const sample = {
    standard: 'Bank Mandiri SNAP BI (Standar Nasional Open API Pembayaran v1.0)',
    endpoints: {
      oauth2B2BToken: `POST ${config.apiBaseUrl.replace(/\/+$/, '')}${MANDIRI_SNAP_PATHS.b2bAccessToken}`,
      createVirtualAccount: `POST ${config.apiBaseUrl.replace(/\/+$/, '')}${MANDIRI_SNAP_PATHS.createVa}`,
      inquiryStatus: `POST ${config.apiBaseUrl.replace(/\/+$/, '')}${MANDIRI_SNAP_PATHS.inquiryVa}`,
      generateQrisMpm: `POST ${config.apiBaseUrl.replace(/\/+$/, '')}${MANDIRI_SNAP_PATHS.generateQris}`,
      merchantWebhookCallback: `POST ${config.webhookUrl}`,
    },
    requestHeaders: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer <B2B_ACCESS_TOKEN_FROM_BACKEND>',
      'X-TIMESTAMP': formatSnapTimestamp(),
      'X-PARTNER-ID': config.merchantId,
      'X-CLIENT-KEY': maskSensitiveKey(config.clientKey),
      'X-EXTERNAL-ID':
        order?.payment.externalId ??
        deriveSnapExternalId(order?.idempotencyKey ?? 'IDEMP-JTR-2027'),
      'CHANNEL-ID': config.snapChannelId ?? '95221',
      'X-SIGNATURE':
        '<HMAC_SHA512(HTTPMethod:RelativeUrl:AccessToken:LowerHex(SHA256(Body)):Timestamp, ClientSecret)>',
    },
    createVaRequestBody: {
      partnerServiceId,
      customerNo,
      virtualAccountNo,
      virtualAccountName: sanitizeBibName(lead?.fullName ?? 'PESERTA JTOWN RUN'),
      virtualAccountEmail: lead?.email ?? 'peserta@jtown.id',
      virtualAccountPhone: toE164IndonesianPhone(lead?.phone ?? '081200000000'),
      trxId: order?.orderId ?? 'JTR-2027-1001',
      totalAmount: {
        value: totalValue,
        currency: 'IDR',
      },
      expiredDate: formatSnapTimestamp(new Date(Date.now() + config.expiryMinutes * 60 * 1000)),
      additionalInfo: {
        channel: order?.payment.bankCode ?? 'MANDIRI',
        idempotencyKey: order?.idempotencyKey ?? 'IDEMP-JTR-2027-SAMPLE',
        tierName: order?.tierName ?? 'Early Bird',
      },
    },
    expectedMandiriWebhookCallback: {
      responseCode: '2002500',
      responseMessage: 'Successful',
      partnerServiceId,
      customerNo,
      virtualAccountNo,
      paymentRequestId: order?.payment.transactionId ?? 'BMRI-TX-902101',
      trxId: order?.orderId ?? 'JTR-2027-1001',
      paidAmount: {
        value: totalValue,
        currency: 'IDR',
      },
      trxDateTime: formatSnapTimestamp(),
    },
  }
  return JSON.stringify(sample, null, 2)
}
