import type {
  CreatePaymentRequest,
  PaymentGatewayConfig,
  PaymentSession,
  PaymentStatus,
  RegistrationOrder,
} from '@/types/funrun'

const sessionByIdempotencyKey = new Map<string, PaymentSession>()

function randomDigits(length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += Math.floor(Math.random() * 10).toString()
  }
  return out
}

function generateVaNumber(prefix: string | undefined, orderId: string): string {
  const cleanPrefix = prefix ?? '88019'
  const suffixFromOrder = orderId.replace(/\D/g, '').slice(-6).padStart(6, '0')
  const tail = randomDigits(3)
  return `${cleanPrefix}${suffixFromOrder}${tail}`
}

function generateQrisPayload(
  merchantId: string,
  orderId: string,
  totalAmount: number,
): string {
  const amt = String(totalAmount)
  const cleanMerchant = merchantId.replace(/[^A-Z0-9]/gi, '').slice(0, 12) || 'JTOWNRUN2027'
  return `00020101021226610014ID.CO.BANKMITRA.WWW011893600880${cleanMerchant}52047999530336054${String(
    amt.length,
  ).padStart(2, '0')}${amt}5802ID5918JTOWN FUN RUN 20276005JTOWN62140110${orderId.slice(-10)}6304F4E9`
}

/**
 * Modular Bank Partner Payment Gateway Adapter with Idempotency Cache.
 * Repeated calls carrying the same `idempotencyKey` return the existing session
 * so the bank gateway never issues a duplicate charge.
 */
export async function createPaymentSession(
  req: CreatePaymentRequest,
  config: PaymentGatewayConfig,
): Promise<PaymentSession> {
  const cached = sessionByIdempotencyKey.get(req.idempotencyKey)
  if (cached) {
    return cached
  }

  const now = new Date()
  const expiresAt = new Date(now.getTime() + config.expiryMinutes * 60 * 1000).toISOString()
  const adminFee = req.channel.adminFee
  const totalAmount = req.amount + adminFee
  const txId = `PG-TX-${Date.now().toString().slice(-6)}${randomDigits(2)}`
  const pgRef = `${req.channel.bankCode}-${randomDigits(8)}`

  if (config.mode === 'production') {
    const endpoint = `${config.apiBaseUrl.replace(/\/+$/, '')}/payments/charge`
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Merchant-Id': config.merchantId,
        'X-Client-Key': config.clientKey,
        'X-Idempotency-Key': req.idempotencyKey,
        'X-Timestamp': now.toISOString(),
      },
      body: JSON.stringify({
        orderId: req.orderId,
        idempotencyKey: req.idempotencyKey,
        channelId: req.channel.id,
        bankCode: req.channel.bankCode,
        amount: req.amount,
        adminFee,
        totalAmount,
        currency: 'IDR',
        description: req.description,
        callbackUrl: config.webhookUrl,
        customer: {
          name: req.customerName,
          email: req.customerEmail,
          phone: req.customerPhone,
        },
        expiryMinutes: config.expiryMinutes,
      }),
    })

    if (!response.ok) {
      const errorText = await response.text().catch(() => '')
      throw new Error(
        `Gagal membuat tagihan di PG Bank (${response.status}): ${errorText || response.statusText}`,
      )
    }

    const data = (await response.json()) as Partial<PaymentSession>
    const prodSession: PaymentSession = {
      transactionId: data.transactionId ?? txId,
      pgReference: data.pgReference ?? pgRef,
      idempotencyKey: req.idempotencyKey,
      channelId: req.channel.id,
      channelName: req.channel.name,
      channelType: req.channel.type,
      bankCode: req.channel.bankCode,
      status: data.status ?? 'PENDING',
      amount: req.amount,
      adminFee,
      totalAmount,
      vaNumber: data.vaNumber,
      qrisPayload: data.qrisPayload,
      paymentUrl: data.paymentUrl,
      createdAt: data.createdAt ?? now.toISOString(),
      expiresAt: data.expiresAt ?? expiresAt,
      gatewayMode: 'production',
      statusNote: 'Menunggu pembayaran melalui PG Bank Mitra',
    }
    sessionByIdempotencyKey.set(req.idempotencyKey, prodSession)
    return prodSession
  }

  // Sandbox mode
  const session: PaymentSession = {
    transactionId: txId,
    pgReference: pgRef,
    idempotencyKey: req.idempotencyKey,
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
    statusNote: 'Menunggu konfirmasi pembayaran (Mode Sandbox PG Bank)',
  }

  if (req.channel.type === 'VIRTUAL_ACCOUNT') {
    session.vaNumber = generateVaNumber(req.channel.vaPrefix, req.orderId)
  } else if (req.channel.type === 'QRIS') {
    session.qrisPayload = generateQrisPayload(config.merchantId, req.orderId, totalAmount)
  } else if (req.channel.type === 'CARD') {
    const last4 = (req.cardLast4 ?? '4242').replace(/\D/g, '').slice(-4).padStart(4, '4')
    session.cardMasked = `4532 •••• •••• ${last4}`
  }

  sessionByIdempotencyKey.set(req.idempotencyKey, session)
  return session
}

/**
 * Applies a simulated or real webhook status transition to a PaymentSession.
 * Rejects further state changes once a session is already `PAID`.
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
    defaultNote = `Pembayaran terverifikasi via ${session.channelName}`
  } else if (nextStatus === 'FAILED') {
    defaultNote = 'Pembayaran ditolak / gagal diproses oleh Bank PG'
  } else if (nextStatus === 'EXPIRED') {
    defaultNote = 'Batas waktu pembayaran Virtual Account / QRIS telah habis'
  }

  const updated: PaymentSession = {
    ...session,
    status: nextStatus,
    paidAt: nextStatus === 'PAID' ? nowIso : session.paidAt,
    statusNote: note ?? defaultNote,
  }
  sessionByIdempotencyKey.set(session.idempotencyKey, updated)
  return updated
}

/**
 * Generates sample JSON payload for Bank PG integration documentation in Admin Dashboard.
 */
export function buildSamplePgPayload(
  order: RegistrationOrder | undefined,
  config: PaymentGatewayConfig,
): string {
  const sample = {
    endpoint: `${config.apiBaseUrl.replace(/\/+$/, '')}/payments/charge`,
    headers: {
      'Content-Type': 'application/json',
      'X-Merchant-Id': config.merchantId,
      'X-Client-Key': config.clientKey,
      'X-Idempotency-Key': order?.idempotencyKey ?? 'IDEMP-JTR-2027-XXXX',
      'X-Signature': '<HMAC-SHA256(body, clientSecret)>',
    },
    requestBody: {
      orderId: order?.orderId ?? 'JTR-2027-1003',
      idempotencyKey: order?.idempotencyKey ?? 'IDEMP-JTR-2027-XXXX',
      channelId: order?.payment.channelId ?? 'partner_bank_va',
      bankCode: order?.payment.bankCode ?? 'MITRA',
      amount: order?.subtotal ?? 155000,
      adminFee: order?.adminFee ?? 0,
      totalAmount: order?.totalAmount ?? 155000,
      pricingTier: order?.tierName ?? 'Early Bird Flash',
      callbackUrl: config.webhookUrl,
      participantsCount: order?.participants.length ?? 1,
    },
    expectedWebhookBody: {
      event: 'PAYMENT_STATUS_UPDATED',
      orderId: order?.orderId ?? 'JTR-2027-1003',
      transactionId: order?.payment.transactionId ?? 'PG-TX-902101',
      status: 'PAID',
      paidAt: new Date().toISOString(),
    },
  }
  return JSON.stringify(sample, null, 2)
}
