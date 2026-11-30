import { computed, ref } from 'vue'
import {
  createDefaultTiers,
  createSeedOrders,
  DEFAULT_CATEGORIES,
  DEFAULT_EVENT_INFO,
  DEFAULT_PG_CONFIG,
} from '@/data/defaultConfig'
import {
  buildETicketEmailHtml,
  clearSentEmailCache,
  DEFAULT_EMAIL_CONFIG,
  dispatchETicketEmail,
} from '@/services/emailTicketService'
import {
  applyGatewayWebhook,
  clearGatewaySessionCache,
  createPaymentSession,
  inquirePaymentSession,
  registerExistingPaymentSessions,
} from '@/services/paymentGateway'
import type {
  BankChannel,
  BuyerContact,
  BuyerView,
  CreateOrderResult,
  EffectiveSalesStatus,
  EmailServiceConfig,
  ETicketRecord,
  GuardEventLog,
  ParticipantBio,
  PaymentGatewayConfig,
  PaymentStatus,
  PortalMode,
  PricingTier,
  RaceCategory,
  RaceCategoryId,
  RegistrationOrder,
  SalesMode,
  WaitlistBroadcast,
  WaitlistEntry,
} from '@/types/funrun'
import {
  escapeCsvCell,
  getCategoryPrice,
  parseLocalDateTime,
  resolveActiveTier,
} from '@/utils/pricing'
import {
  isValidEmail,
  isValidEndpointUrl,
  isValidIndonesianPhone,
  sanitizeBibName,
  sanitizeEmail,
  sanitizePhoneDigits,
  sanitizeText,
  secureRandomToken,
  toE164IndonesianPhone,
} from '@/utils/security'

export const MAX_TICKETS_PER_ORDER = 10

const STORAGE_KEYS = {
  tiers: 'jtownrun_2027_v5_tiers',
  salesMode: 'jtownrun_2027_v5_sales_mode',
  waitlist: 'jtownrun_2027_v5_waitlist',
  broadcast: 'jtownrun_2027_v5_broadcast',
  myWaitlistId: 'jtownrun_2027_v5_my_waitlist',
  pgConfig: 'jtownrun_2027_v6_mandiri_pg_config',
  emailConfig: 'jtownrun_2027_v6_email_config',
  orders: 'jtownrun_2027_v5_orders',
  categories: 'jtownrun_2027_v6_categories',
  guardLogs: 'jtownrun_2027_v5_guard_logs',
} as const

const SESSION_KEYS = {
  activeOrderId: 'jtownrun_active_order_id',
  checkoutIdempKey: 'jtownrun_checkout_idemp_key',
} as const

const MAX_WAITLIST_ENTRIES = 600
const MAX_GUARD_LOGS = 80

const hasBrowserStorage = (): boolean =>
  typeof globalThis !== 'undefined' && typeof globalThis.localStorage !== 'undefined'

const hasSessionStorage = (): boolean =>
  typeof globalThis !== 'undefined' && typeof globalThis.sessionStorage !== 'undefined'

function safeLoad<T>(key: string, fallback: () => T): T {
  if (!hasBrowserStorage()) return fallback()
  try {
    const raw = globalThis.localStorage.getItem(key)
    if (!raw) return fallback()
    return JSON.parse(raw) as T
  } catch {
    return fallback()
  }
}

function safeSave<T>(key: string, value: T): boolean {
  if (!hasBrowserStorage()) return true
  const serialized = JSON.stringify(value)
  try {
    globalThis.localStorage.setItem(key, serialized)
    return true
  } catch {
    try {
      globalThis.localStorage.removeItem(STORAGE_KEYS.guardLogs)
      globalThis.localStorage.setItem(key, serialized)
      return true
    } catch {
      return false
    }
  }
}

function readHashPortalMode(): PortalMode {
  if (typeof window === 'undefined') return 'buyer'
  return window.location.hash.toLowerCase().startsWith('#/admin') ? 'admin' : 'buyer'
}

function scrollWindowTop(): void {
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

const portalMode = ref<PortalMode>(readHashPortalMode())
const buyerView = ref<BuyerView>('home')
const preselectedCategoryId = ref<RaceCategoryId>('funrun')
const lastCheckedQuery = ref('')

const adminSessionExpiresAt = ref<number | null>(null)
const isAdminAuthenticated = ref<boolean>(false)
const isCheckingAdminSession = ref<boolean>(false)
const adminLockoutUntilMs = ref<number>(0)

function loadNormalizedCategories(): RaceCategory[] {
  const loaded = safeLoad(STORAGE_KEYS.categories, () => structuredClone(DEFAULT_CATEGORIES))
  return DEFAULT_CATEGORIES.map((defCat) => {
    const cached = loaded.find((c) => c.id === defCat.id)
    if (!cached) return structuredClone(defCat)
    return {
      ...structuredClone(defCat),
      quota: cached.quota || defCat.quota,
      registeredCount: cached.registeredCount ?? 0,
    }
  })
}

function loadNormalizedPgConfig(): PaymentGatewayConfig {
  const loaded = safeLoad(STORAGE_KEYS.pgConfig, () => structuredClone(DEFAULT_PG_CONFIG))
  if (!loaded.billerCode || !loaded.channels?.some((c) => c.id === 'mandiri_va')) {
    return structuredClone(DEFAULT_PG_CONFIG)
  }
  return {
    ...DEFAULT_PG_CONFIG,
    ...loaded,
    billerCode: loaded.billerCode ?? DEFAULT_PG_CONFIG.billerCode,
    snapChannelId: loaded.snapChannelId ?? DEFAULT_PG_CONFIG.snapChannelId,
  }
}

function loadNormalizedOrders(): RegistrationOrder[] {
  const rawOrders = safeLoad(STORAGE_KEYS.orders, () => createSeedOrders())
  return rawOrders.map((ord) => {
    const lead = ord.participants[0]
    const bookingCode = ord.bookingCode || `JTR-${ord.orderId.replace(/\D/g, '').slice(-6)}`
    const buyer: BuyerContact = ord.buyer ?? {
      fullName: lead?.fullName ?? 'Pemesan Tiket',
      email: lead?.email ?? 'info@jtown.id',
      phone: lead?.phone ?? '081200000000',
    }
    return {
      ...ord,
      bookingCode,
      buyer,
      participants: ord.participants.map((p) => ({
        ...p,
        categoryId: p.categoryId ?? ord.categoryId,
        categoryName: p.categoryName ?? ord.categoryName,
      })),
    }
  })
}

const categories = ref<RaceCategory[]>(loadNormalizedCategories())
const tiers = ref<PricingTier[]>(safeLoad(STORAGE_KEYS.tiers, () => createDefaultTiers()))
const pgConfig = ref<PaymentGatewayConfig>(loadNormalizedPgConfig())
const emailConfig = ref<EmailServiceConfig>(
  safeLoad(STORAGE_KEYS.emailConfig, () => structuredClone(DEFAULT_EMAIL_CONFIG)),
)
const orders = ref<RegistrationOrder[]>(loadNormalizedOrders())
const guardLogs = ref<GuardEventLog[]>(safeLoad(STORAGE_KEYS.guardLogs, () => []))
const salesMode = ref<SalesMode>(safeLoad(STORAGE_KEYS.salesMode, () => 'coming_soon'))
const waitlist = ref<WaitlistEntry[]>(safeLoad(STORAGE_KEYS.waitlist, () => []))
const lastBroadcast = ref<WaitlistBroadcast | null>(
  safeLoad(STORAGE_KEYS.broadcast, () => null),
)
const myWaitlistId = ref<string | null>(safeLoad(STORAGE_KEYS.myWaitlistId, () => null))

registerExistingPaymentSessions(orders.value)

function reconcileRegisteredCountsFromOrders(): void {
  const paidCounts: Record<RaceCategoryId, number> = { funrun: 0, kiddash: 0 }
  for (const order of orders.value) {
    if (order.payment.status !== 'PAID') continue
    for (const p of order.participants) {
      const pCat = p.categoryId ?? order.categoryId
      paidCounts[pCat] += 1
    }
  }
  for (const cat of categories.value) {
    if (cat.registeredCount < paidCounts[cat.id]) {
      cat.registeredCount = paidCounts[cat.id]
    }
  }
}
reconcileRegisteredCountsFromOrders()

// Per-key and per-buyer synchronous anti-double-payment locks
const inFlightIdempotencyKeys = new Set<string>()
const inFlightFingerprints = new Set<string>()
const settlingOrderIds = new Set<string>()
const inFlightReservedSeats: Record<RaceCategoryId, number> = { funrun: 0, kiddash: 0 }
const isPaymentLocked = ref(false)

let orderSequenceCounter = (() => {
  let maxSeq = 1000
  for (const existing of orders.value) {
    const match = /^JTR-2027-(\d+)/.exec(existing.orderId)
    const parsed = match?.[1] ? Number(match[1]) : 0
    if (Number.isFinite(parsed) && parsed > maxSeq) {
      maxSeq = parsed
    }
  }
  return maxSeq
})()

const nowMs = ref<number>(Date.now())
const simulatedNowMs = ref<number | null>(null)
let initialized = false
let intervalHandle: ReturnType<typeof globalThis.setInterval> | null = null

function ensureInitialized(): void {
  if (initialized) return
  initialized = true

  if (typeof window !== 'undefined') {
    intervalHandle = globalThis.setInterval(() => {
      const currentNow = Date.now()
      nowMs.value = currentNow
      if (simulatedNowMs.value !== null) {
        simulatedNowMs.value += 1000
      }
      if (
        isAdminAuthenticated.value &&
        adminSessionExpiresAt.value !== null &&
        currentNow > adminSessionExpiresAt.value
      ) {
        logoutAdmin()
      }
      sweepExpiredPendingOrders(currentNow)
      if (isSalesOpen.value && waitlist.value.some((w) => !w.notifiedAt)) {
        notifyWaitlistNow()
      }
    }, 1000)

    window.addEventListener('hashchange', () => {
      portalMode.value = readHashPortalMode()
    })
  }
}

export function stopStoreClock(): void {
  if (intervalHandle !== null) {
    globalThis.clearInterval(intervalHandle)
    intervalHandle = null
  }
  initialized = false
}

const effectiveNowMs = computed<number>(() => simulatedNowMs.value ?? nowMs.value)
const pricingState = computed(() => resolveActiveTier(tiers.value, effectiveNowMs.value))
const effectiveSalesStatus = computed<EffectiveSalesStatus>(() => {
  if (salesMode.value === 'coming_soon') return 'COMING_SOON'
  if (salesMode.value === 'closed') return 'CLOSED'
  if (salesMode.value === 'open') return 'OPEN'
  if (pricingState.value.phase === 'COMING_SOON') return 'COMING_SOON'
  if (pricingState.value.phase === 'ENDED') return 'CLOSED'
  return 'OPEN'
})
const isSalesOpen = computed<boolean>(() => effectiveSalesStatus.value === 'OPEN')
const myWaitlistEntry = computed<WaitlistEntry | null>(
  () => waitlist.value.find((w) => w.id === myWaitlistId.value) ?? waitlist.value[0] ?? null,
)
const enabledChannels = computed<BankChannel[]>(() =>
  pgConfig.value.channels.filter((c) => c.enabled),
)
const adminLockoutRemainingSec = computed<number>(() =>
  Math.max(0, Math.ceil((adminLockoutUntilMs.value - nowMs.value) / 1000)),
)

function persistAll(): void {
  safeSave(STORAGE_KEYS.orders, orders.value)
  safeSave(STORAGE_KEYS.categories, categories.value)
  safeSave(STORAGE_KEYS.tiers, tiers.value)
  safeSave(STORAGE_KEYS.salesMode, salesMode.value)
  safeSave(STORAGE_KEYS.waitlist, waitlist.value.slice(0, MAX_WAITLIST_ENTRIES))
  safeSave(STORAGE_KEYS.broadcast, lastBroadcast.value)
  safeSave(STORAGE_KEYS.myWaitlistId, myWaitlistId.value)
  safeSave(STORAGE_KEYS.pgConfig, pgConfig.value)
  safeSave(STORAGE_KEYS.emailConfig, emailConfig.value)
  safeSave(STORAGE_KEYS.guardLogs, guardLogs.value.slice(0, MAX_GUARD_LOGS))
}

function recordGuardEvent(
  reason: GuardEventLog['reason'],
  message: string,
  orderId?: string,
  idempotencyKey?: string,
): void {
  guardLogs.value.unshift({
    id: `GRD-${Date.now()}-${secureRandomToken(4)}`,
    timestamp: new Date().toISOString(),
    reason,
    orderId,
    idempotencyKey,
    message: sanitizeText(message, 220),
  })
  if (guardLogs.value.length > MAX_GUARD_LOGS) {
    guardLogs.value.length = MAX_GUARD_LOGS
  }
  safeSave(STORAGE_KEYS.guardLogs, guardLogs.value)
}

function sweepExpiredPendingOrders(referenceNowMs: number = Date.now()): number {
  let expiredCount = 0
  for (let i = 0; i < orders.value.length; i++) {
    const ord = orders.value[i]
    if (!ord || ord.payment.status !== 'PENDING') continue
    if (settlingOrderIds.has(ord.orderId)) continue

    const expiresMs = new Date(ord.payment.expiresAt).getTime()
    if (Number.isFinite(expiresMs) && referenceNowMs >= expiresMs) {
      const updatedPayment = applyGatewayWebhook(
        ord.payment,
        'EXPIRED',
        'Batas waktu pembayaran berakhir otomatis. Silakan buat ulang pembayaran baru.',
      )
      orders.value[i] = {
        ...ord,
        payment: updatedPayment,
      }
      expiredCount += 1
    }
  }

  if (expiredCount > 0) {
    persistAll()
  }
  return expiredCount
}

/**
 * Counts seats currently held by active (unexpired) `PENDING` orders + in-flight requests per category.
 */
function getReservedPendingCount(
  categoryId: RaceCategoryId,
  referenceNowMs: number = Date.now(),
): number {
  let reserved = inFlightReservedSeats[categoryId] ?? 0
  for (const ord of orders.value) {
    if (ord.payment.status !== 'PENDING') continue
    const expMs = new Date(ord.payment.expiresAt).getTime()
    if (expMs <= referenceNowMs) continue
    for (const p of ord.participants) {
      if ((p.categoryId ?? ord.categoryId) === categoryId) {
        reserved += 1
      }
    }
  }
  return reserved
}

function getAvailableQuota(
  categoryId: RaceCategoryId,
  referenceNowMs: number = Date.now(),
): number {
  const cat = categories.value.find((c) => c.id === categoryId)
  if (!cat) return 0
  const reserved = getReservedPendingCount(categoryId, referenceNowMs)
  return Math.max(0, cat.quota - cat.registeredCount - reserved)
}

function switchPortal(mode: PortalMode): void {
  portalMode.value = mode
  if (typeof window !== 'undefined') {
    const targetHash = mode === 'admin' ? '#/admin' : '#/'
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash
    }
  }
  scrollWindowTop()
}

function setBuyerView(view: BuyerView): void {
  if (portalMode.value !== 'buyer') {
    switchPortal('buyer')
  }
  buyerView.value = view
  scrollWindowTop()
}

function startRegistration(categoryId?: RaceCategoryId): void {
  if (categoryId) {
    preselectedCategoryId.value = categoryId
  }
  setBuyerView('register')
}

async function checkAdminSession(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    isAdminAuthenticated.value = false
    adminSessionExpiresAt.value = null
    return false
  }

  isCheckingAdminSession.value = true
  try {
    const res = await fetch('/api/admin-auth', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    const data = (await res.json().catch(() => ({}))) as {
      authenticated?: boolean
      expiresAt?: number | null
    }
    if (res.ok && data.authenticated) {
      isAdminAuthenticated.value = true
      adminSessionExpiresAt.value = typeof data.expiresAt === 'number' ? data.expiresAt : null
      return true
    }
    isAdminAuthenticated.value = false
    adminSessionExpiresAt.value = null
    return false
  } catch {
    isAdminAuthenticated.value = false
    adminSessionExpiresAt.value = null
    return false
  } finally {
    isCheckingAdminSession.value = false
  }
}

async function loginAdmin(
  pin: string,
): Promise<{ ok: boolean; error?: string; lockoutSec?: number }> {
  const currentNow = Date.now()
  if (currentNow < adminLockoutUntilMs.value) {
    const remaining = Math.max(1, Math.ceil((adminLockoutUntilMs.value - currentNow) / 1000))
    return {
      ok: false,
      lockoutSec: remaining,
      error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${remaining} detik.`,
    }
  }

  const cleanPin = sanitizeText(pin, 64)
  if (!cleanPin) {
    return { ok: false, error: 'Masukkan PIN Admin terlebih dahulu.' }
  }

  try {
    const res = await fetch('/api/admin-auth', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', pin: cleanPin }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      authenticated?: boolean
      expiresAt?: number | null
      lockoutSec?: number
      error?: string
    }

    if (res.ok && data.ok && data.authenticated) {
      isAdminAuthenticated.value = true
      adminSessionExpiresAt.value = typeof data.expiresAt === 'number' ? data.expiresAt : null
      adminLockoutUntilMs.value = 0
      return { ok: true }
    }

    if (typeof data.lockoutSec === 'number' && data.lockoutSec > 0) {
      adminLockoutUntilMs.value = Date.now() + data.lockoutSec * 1000
      recordGuardEvent(
        'RATE_LIMIT_LOCK',
        `Terlalu banyak percobaan PIN Admin gagal. Login dikunci selama ${data.lockoutSec} detik.`,
      )
    }

    return {
      ok: false,
      lockoutSec: data.lockoutSec,
      error: data.error || 'PIN Admin tidak sesuai.',
    }
  } catch {
    return {
      ok: false,
      error: 'Gagal terhubung ke server autentikasi Admin. Pastikan server API berjalan.',
    }
  }
}

async function logoutAdmin(): Promise<void> {
  isAdminAuthenticated.value = false
  adminSessionExpiresAt.value = null
  simulatedNowMs.value = null
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      await fetch('/api/admin-auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      })
    } catch {
      // ignore network errors during logout cleanup
    }
  }
}

export function generateIdempotencyKey(): string {
  return `IDEMP-JTR-${Date.now().toString(36).toUpperCase()}-${secureRandomToken(8)}`
}

function getOrCreateCheckoutIdempotencyKey(): string {
  if (!hasSessionStorage()) return generateIdempotencyKey()
  try {
    const existing = globalThis.sessionStorage.getItem(SESSION_KEYS.checkoutIdempKey)
    if (existing && /^IDEMP-JTR-[A-Z0-9-]+$/.test(existing)) return existing
    const fresh = generateIdempotencyKey()
    globalThis.sessionStorage.setItem(SESSION_KEYS.checkoutIdempKey, fresh)
    return fresh
  } catch {
    return generateIdempotencyKey()
  }
}

function rotateCheckoutIdempotencyKey(): string {
  const fresh = generateIdempotencyKey()
  if (hasSessionStorage()) {
    try {
      globalThis.sessionStorage.setItem(SESSION_KEYS.checkoutIdempKey, fresh)
      globalThis.sessionStorage.removeItem(SESSION_KEYS.activeOrderId)
    } catch {
      // ignore
    }
  }
  return fresh
}

function saveActiveOrderId(orderId: string | null): void {
  if (!hasSessionStorage()) return
  try {
    if (orderId) {
      globalThis.sessionStorage.setItem(SESSION_KEYS.activeOrderId, orderId)
    } else {
      globalThis.sessionStorage.removeItem(SESSION_KEYS.activeOrderId)
    }
  } catch {
    // ignore
  }
}

function getOrderById(orderId: string): RegistrationOrder | null {
  if (!orderId) return null
  return orders.value.find((o) => o.orderId === orderId) ?? null
}

function getActiveSessionOrder(): RegistrationOrder | null {
  if (!hasSessionStorage()) return null
  try {
    const activeId = globalThis.sessionStorage.getItem(SESSION_KEYS.activeOrderId)
    if (!activeId) return null
    return getOrderById(activeId)
  } catch {
    return null
  }
}

function buildBuyerFingerprint(
  buyer: BuyerContact,
  categoryBreakdownKey: string,
): string {
  const email = sanitizeEmail(buyer.email)
  const phone = sanitizePhoneDigits(buyer.phone)
  return `${email}|${phone}|${categoryBreakdownKey}`
}

function allocateUniqueOrderId(): string {
  const existingIds = new Set(orders.value.map((o) => o.orderId))
  while (true) {
    orderSequenceCounter += 1
    const candidate = `JTR-2027-${orderSequenceCounter}-${secureRandomToken(2)}`
    if (!existingIds.has(candidate)) {
      return candidate
    }
  }
}

function allocateUniqueBookingCode(): string {
  const existingCodes = new Set(orders.value.map((o) => o.bookingCode))
  while (true) {
    const candidate = `JTR-${secureRandomToken(6)}`
    if (!existingCodes.has(candidate)) {
      return candidate
    }
  }
}

function sanitizeParticipantBio(
  p: ParticipantBio,
  fallbackCategoryId: RaceCategoryId,
  fallbackBuyer: BuyerContact,
  activeTier: PricingTier,
): ParticipantBio {
  const catId = p.categoryId ?? fallbackCategoryId
  const catObj = categories.value.find((c) => c.id === catId)
  const fullName = sanitizeText(p.fullName, 80)
  const rawBib = p.bibName ? sanitizeBibName(p.bibName) : sanitizeBibName(fullName)
  const cleanEmail = sanitizeEmail(p.email) || sanitizeEmail(fallbackBuyer.email)
  const cleanPhone = sanitizePhoneDigits(p.phone) || sanitizePhoneDigits(fallbackBuyer.phone)

  return {
    ...p,
    categoryId: catId,
    categoryName: catObj?.name ?? (catId === 'kiddash' ? 'Kids Dash (Anak-anak)' : 'Fun Run (Dewasa)'),
    unitPrice: getCategoryPrice(activeTier, catId),
    fullName,
    bibName: rawBib || 'RUNNER',
    email: cleanEmail,
    phone: cleanPhone,
    emergencyName: sanitizeText(p.emergencyName, 80) || sanitizeText(fallbackBuyer.fullName, 80),
    emergencyPhone: sanitizePhoneDigits(p.emergencyPhone) || cleanPhone,
  }
}

/**
 * Generates sequential, strictly collision-free BIB numbers (`FR-1001..`, `KD-2001..`)
 * AND individual E-Ticket numbers (`ETK-...-01`) per participant category!
 */
function assignBibAndTicketNumbersForOrder(order: RegistrationOrder): ParticipantBio[] {
  const usedBibsByCat: Record<RaceCategoryId, Set<string>> = {
    funrun: new Set<string>(),
    kiddash: new Set<string>(),
  }
  const highestByCat: Record<RaceCategoryId, number> = {
    funrun: (categories.value.find((c) => c.id === 'funrun')?.bibStartNumber ?? 1001) - 1,
    kiddash: (categories.value.find((c) => c.id === 'kiddash')?.bibStartNumber ?? 2001) - 1,
  }

  for (const existing of orders.value) {
    for (const p of existing.participants) {
      if (!p.assignedBibNumber) continue
      const pCat = p.categoryId ?? existing.categoryId
      usedBibsByCat[pCat].add(p.assignedBibNumber)
      const parts = p.assignedBibNumber.split('-')
      const numPart = Number(parts[1])
      if (!Number.isNaN(numPart) && numPart > highestByCat[pCat]) {
        highestByCat[pCat] = numPart
      }
    }
  }

  const orderDigits = order.orderId.replace(/\D/g, '').slice(-6) || '202701'

  return order.participants.map((p, idx) => {
    const pCat = p.categoryId ?? order.categoryId
    const catConfig = categories.value.find((c) => c.id === pCat)
    const prefix = catConfig?.bibPrefix ?? (pCat === 'kiddash' ? 'KD' : 'FR')

    let bib = p.assignedBibNumber ?? ''
    if (!bib) {
      do {
        highestByCat[pCat] += 1
        bib = `${prefix}-${highestByCat[pCat]}`
      } while (usedBibsByCat[pCat].has(bib))
      usedBibsByCat[pCat].add(bib)
    }

    const seq = String(idx + 1).padStart(2, '0')
    const ticketNumber = p.ticketNumber ?? `ETK-${orderDigits}-${seq}`
    const qrPayload =
      p.ticketQrPayload ??
      `JTOWN2027|BOOK:${order.bookingCode}|ETK:${ticketNumber}|BIB:${bib}|NAME:${p.bibName}`

    return {
      ...p,
      categoryId: pCat,
      assignedBibNumber: bib,
      ticketNumber,
      ticketQrPayload: qrPayload,
    }
  })
}

function buildImmediateETicketRecord(order: RegistrationOrder): ETicketRecord {
  const primaryRecipient = sanitizeEmail(order.buyer.email)
  const ccSet = new Set<string>()
  for (const p of order.participants) {
    const pMail = sanitizeEmail(p.email)
    if (isValidEmail(pMail) && pMail !== primaryRecipient) {
      ccSet.add(pMail)
    }
  }
  const ccEmails = Array.from(ccSet)
  const subject = `[E-Ticket Resmi] ${DEFAULT_EVENT_INFO.brandName} — Kode Booking ${order.bookingCode} (${order.participants.length} Tiket)`
  const emailHtml = buildETicketEmailHtml(order)
  const isBrowserRuntime = typeof window !== 'undefined'
  const sentAt = new Date().toISOString()

  return {
    bookingCode: order.bookingCode,
    status: isBrowserRuntime || emailConfig.value.mode === 'production' ? 'SENDING' : 'SENT',
    recipientEmail: primaryRecipient,
    ccEmails,
    subject,
    messageId: `ETK-MAIL-${order.bookingCode}-${secureRandomToken(4)}`,
    sentAt: isBrowserRuntime || emailConfig.value.mode === 'production' ? undefined : sentAt,
    attempts: 1,
    deliveryMode: isBrowserRuntime ? 'smtp_relay' : 'sandbox_outbox',
    lastNote: isBrowserRuntime
      ? `Sedang mengirim E-Ticket ke ${primaryRecipient}...`
      : `E-Ticket resmi (${order.participants.length} tiket) otomatis terkirim ke ${primaryRecipient}${ccEmails.length > 0 ? ` (+${ccEmails.length} email peserta)` : ''}.`,
    emailHtml,
  }
}

function summarizeCategoryCounts(counts: Record<RaceCategoryId, number>): string {
  const parts: string[] = []
  if (counts.funrun > 0) {
    parts.push(counts.funrun === 1 ? 'Fun Run (Dewasa)' : `${counts.funrun}x Fun Run (Dewasa)`)
  }
  if (counts.kiddash > 0) {
    parts.push(
      counts.kiddash === 1 ? 'Kids Dash (Anak-anak)' : `${counts.kiddash}x Kids Dash (Anak-anak)`,
    )
  }
  return parts.join(' + ') || 'Fun Run (Dewasa)'
}

/**
 * Creates a multi-ticket / multi-passenger booking (up to 10 tickets with distinct names & categories)
 * for 1 Buyer/Booker, protected against double-clicks, idempotency replays, and quota overbooking.
 */
async function createOrderAndPayment(params: {
  categoryId: RaceCategoryId
  buyer?: BuyerContact
  participants: ParticipantBio[]
  waiverAccepted: boolean
  channel: BankChannel
  idempotencyKey: string
  cardLast4?: string
}): Promise<CreateOrderResult> {
  if (!isSalesOpen.value) {
    throw new Error(
      effectiveSalesStatus.value === 'COMING_SOON'
        ? 'Penjualan tiket masih Coming Soon dan belum dibuka.'
        : 'Penjualan tiket sudah ditutup.',
    )
  }

  if (!params.waiverAccepted) {
    throw new Error('Pernyataan kesehatan dan ketentuan peserta wajib disetujui.')
  }

  if (params.participants.length < 1 || params.participants.length > MAX_TICKETS_PER_ORDER) {
    throw new Error(
      `Jumlah tiket per pemesanan harus antara 1 hingga ${MAX_TICKETS_PER_ORDER} peserta.`,
    )
  }

  const nowEpoch = Date.now()
  sweepExpiredPendingOrders(nowEpoch)

  const activeResolution = pricingState.value
  const lockedTier = activeResolution.activeTier

  const rawLead = params.participants[0]
  const resolvedBuyer: BuyerContact = {
    fullName: sanitizeText(params.buyer?.fullName ?? rawLead?.fullName ?? '', 80),
    email: sanitizeEmail(params.buyer?.email ?? rawLead?.email ?? ''),
    phone: sanitizePhoneDigits(params.buyer?.phone ?? rawLead?.phone ?? ''),
  }

  const sanitizedParticipants = params.participants.map((p) =>
    sanitizeParticipantBio(p, params.categoryId, resolvedBuyer, lockedTier),
  )

  const requestedByCat: Record<RaceCategoryId, number> = { funrun: 0, kiddash: 0 }
  for (const p of sanitizedParticipants) {
    requestedByCat[p.categoryId ?? params.categoryId] += 1
  }

  const breakdownKey = `FR:${requestedByCat.funrun}|KD:${requestedByCat.kiddash}`
  const fingerprint = buildBuyerFingerprint(resolvedBuyer, breakdownKey)

  // Layer 1: Per-key & per-buyer in-flight double-click guard
  if (
    inFlightIdempotencyKeys.has(params.idempotencyKey) ||
    inFlightFingerprints.has(fingerprint)
  ) {
    recordGuardEvent(
      'IN_FLIGHT_CLICK',
      'Klik ganda terdeteksi saat pemesanan peserta yang sama sedang diproses. Permintaan kedua diblokir.',
      undefined,
      params.idempotencyKey,
    )
    const existing = orders.value.find((o) => o.idempotencyKey === params.idempotencyKey)
    if (existing) {
      return {
        order: existing,
        blockedDuplicate: true,
        guardMessage:
          'Permintaan pembayaran sedang diproses. Tombol dikunci untuk mencegah pemotongan saldo ganda.',
      }
    }
    throw new Error(
      'Pemesanan Anda sedang diproses, mohon tunggu sebentar agar tidak terjadi pembayaran ganda.',
    )
  }

  // Layer 2: Idempotency key check against existing orders
  const byIdemp = orders.value.find((o) => o.idempotencyKey === params.idempotencyKey)
  if (byIdemp) {
    recordGuardEvent(
      'IDEMPOTENCY_HIT',
      `Idempotency Key ${params.idempotencyKey} sudah dipakai pada ${byIdemp.orderId}. Tagihan lama dikembalikan tanpa membuat tagihan baru.`,
      byIdemp.orderId,
      params.idempotencyKey,
    )
    saveActiveOrderId(byIdemp.orderId)
    return {
      order: byIdemp,
      blockedDuplicate: true,
      guardMessage:
        byIdemp.payment.status === 'PAID'
          ? `Order ${byIdemp.orderId} sudah LUNAS dan E-Ticket telah dikirim ke ${byIdemp.buyer.email}.`
          : `Tagihan aktif ${byIdemp.orderId} sudah tersedia. Menampilkan transaksi yang sama tanpa membuat tagihan baru.`,
    }
  }

  // Layer 3: Active unexpired PENDING duplicate check by buyer fingerprint
  const activePending = orders.value.find((o) => {
    if (o.buyerFingerprint !== fingerprint) return false
    if (o.payment.status !== 'PENDING') return false
    return new Date(o.payment.expiresAt).getTime() > nowEpoch
  })

  if (activePending) {
    recordGuardEvent(
      'ACTIVE_PENDING_ORDER',
      `Pemesan dengan kontak sama masih memiliki tagihan PENDING aktif (${activePending.orderId}). Tagihan baru diblokir.`,
      activePending.orderId,
      params.idempotencyKey,
    )
    saveActiveOrderId(activePending.orderId)
    return {
      order: activePending,
      blockedDuplicate: true,
      guardMessage: `Anda masih memiliki tagihan aktif (${activePending.orderId}) yang belum dibayar. Sistem mengalihkan ke tagihan tersebut agar tidak terjadi pembayaran ganda.`,
    }
  }

  // Layer 4: Atomic Quota & Pending Reservation Guard per category
  for (const catId of ['funrun', 'kiddash'] as const) {
    const needed = requestedByCat[catId]
    if (needed <= 0) continue
    const cat = categories.value.find((c) => c.id === catId)
    if (!cat) {
      throw new Error('Kategori tiket tidak ditemukan.')
    }
    const availableSeats = getAvailableQuota(catId, nowEpoch)
    if (needed > availableSeats) {
      recordGuardEvent(
        'QUOTA_RESERVATION_GUARD',
        `Permintaan ${needed} tiket ${cat.name} ditolak karena sisa slot tersedia tinggal ${availableSeats}.`,
        undefined,
        params.idempotencyKey,
      )
      throw new Error(
        availableSeats <= 0
          ? `Mohon maaf, kuota kategori ${cat.name} sudah penuh (termasuk tagihan aktif peserta lain).`
          : `Sisa kuota tersedia untuk ${cat.name} tinggal ${availableSeats} tiket.`,
      )
    }
  }

  // Synchronously lock buyer + idempotency key + per-category seat reservations BEFORE any `await`
  inFlightIdempotencyKeys.add(params.idempotencyKey)
  inFlightFingerprints.add(fingerprint)
  inFlightReservedSeats.funrun += requestedByCat.funrun
  inFlightReservedSeats.kiddash += requestedByCat.kiddash
  isPaymentLocked.value = inFlightIdempotencyKeys.size > 0

  const orderId = allocateUniqueOrderId()
  const bookingCode = allocateUniqueBookingCode()

  try {
    const quantity = sanitizedParticipants.length
    const subtotal = sanitizedParticipants.reduce(
      (sum, p) => sum + (p.unitPrice ?? getCategoryPrice(lockedTier, p.categoryId ?? params.categoryId)),
      0,
    )
    const primaryCatId: RaceCategoryId =
      requestedByCat.funrun >= requestedByCat.kiddash ? 'funrun' : 'kiddash'
    const categorySummary = summarizeCategoryCounts(requestedByCat)
    const unitPriceRepresentative = Math.round(subtotal / quantity)

    const paymentSession = await createPaymentSession(
      {
        orderId,
        idempotencyKey: params.idempotencyKey,
        amount: subtotal,
        channel: params.channel,
        customerName: resolvedBuyer.fullName || 'Pemesan Tiket',
        customerEmail: resolvedBuyer.email || 'info@jtown.id',
        customerPhone: resolvedBuyer.phone || '081200000000',
        description: `Booking ${bookingCode} — ${categorySummary} (${lockedTier.name})`,
        cardLast4: params.cardLast4,
      },
      pgConfig.value,
    )

    const newOrder: RegistrationOrder = {
      orderId,
      bookingCode,
      idempotencyKey: params.idempotencyKey,
      buyerFingerprint: fingerprint,
      buyer: resolvedBuyer,
      createdAt: new Date().toISOString(),
      pricingTimestampUsed: new Date(effectiveNowMs.value).toISOString(),
      categoryId: primaryCatId,
      categoryName: categorySummary,
      tierId: lockedTier.id,
      tierName: lockedTier.name,
      unitPrice: unitPriceRepresentative,
      quantity,
      subtotal,
      adminFee: paymentSession.adminFee,
      totalAmount: paymentSession.totalAmount,
      waiverAccepted: params.waiverAccepted,
      participants: sanitizedParticipants,
      payment: paymentSession,
    }

    orders.value.unshift(newOrder)
    saveActiveOrderId(newOrder.orderId)
    persistAll()
    return {
      order: newOrder,
      blockedDuplicate: false,
    }
  } finally {
    inFlightReservedSeats.funrun = Math.max(0, inFlightReservedSeats.funrun - requestedByCat.funrun)
    inFlightReservedSeats.kiddash = Math.max(
      0,
      inFlightReservedSeats.kiddash - requestedByCat.kiddash,
    )
    inFlightIdempotencyKeys.delete(params.idempotencyKey)
    inFlightFingerprints.delete(fingerprint)
    isPaymentLocked.value = inFlightIdempotencyKeys.size > 0
  }
}

/**
 * Processes Bank Mandiri SNAP BI webhook / settlement transitions:
 * - Issues unique BIB numbers & individual E-Ticket numbers per participant
 * - Automatically generates & dispatches the official E-Ticket email to `order.buyer.email`
 */
function handlePaymentWebhook(
  orderId: string,
  nextStatus: PaymentStatus,
  note?: string,
  options?: { paidAmount?: number },
): { order: RegistrationOrder | null; blocked: boolean; message?: string } {
  const idx = orders.value.findIndex((o) => o.orderId === orderId)
  if (idx === -1) return { order: null, blocked: false, message: 'Order ID tidak ditemukan.' }

  const existing = orders.value[idx]
  if (!existing) return { order: null, blocked: false }

  if (existing.payment.status === 'PAID') {
    if (nextStatus === 'PAID') {
      const msg = `Transaksi ${orderId} sudah berstatus LUNAS. Webhook/settlement duplikat diabaikan agar kuota, BIB & E-Ticket tidak terbit ganda.`
      recordGuardEvent('ALREADY_PAID_LOCK', msg, orderId, existing.idempotencyKey)
      return { order: existing, blocked: true, message: msg }
    }
    const msg = `Transaksi ${orderId} sudah LUNAS dan tidak dapat diubah kembali menjadi ${nextStatus}.`
    recordGuardEvent('ALREADY_PAID_LOCK', msg, orderId, existing.idempotencyKey)
    return { order: existing, blocked: true, message: msg }
  }

  if (
    nextStatus === 'PAID' &&
    options?.paidAmount !== undefined &&
    Math.round(options.paidAmount) !== Math.round(existing.totalAmount)
  ) {
    const msg = `Nominal webhook (${options.paidAmount}) tidak sesuai dengan tagihan ${orderId} (${existing.totalAmount}). Settlement ditolak.`
    recordGuardEvent('WEBHOOK_SECURITY_REJECT', msg, orderId, existing.idempotencyKey)
    return { order: existing, blocked: true, message: msg }
  }

  if (settlingOrderIds.has(orderId)) {
    const msg = `Settlement ${orderId} sedang berjalan — permintaan berulang diblokir.`
    recordGuardEvent('IN_FLIGHT_CLICK', msg, orderId, existing.idempotencyKey)
    return { order: existing, blocked: true, message: msg }
  }

  settlingOrderIds.add(orderId)
  try {
    const wasExpiredOrFailed =
      existing.payment.status === 'EXPIRED' || existing.payment.status === 'FAILED'

    const updatedPayment = applyGatewayWebhook(existing.payment, nextStatus, note)

    let updatedParticipants = existing.participants
    let eticketRecord = existing.eticket

    if (nextStatus === 'PAID') {
      const alreadyHadBibs = existing.participants.every((p) => Boolean(p.assignedBibNumber))
      const draftOrder: RegistrationOrder = {
        ...existing,
        payment: updatedPayment,
      }
      updatedParticipants = assignBibAndTicketNumbersForOrder(draftOrder)

      if (!alreadyHadBibs) {
        for (const p of updatedParticipants) {
          const pCatId = p.categoryId ?? existing.categoryId
          const cat = categories.value.find((c) => c.id === pCatId)
          if (cat) {
            cat.registeredCount += 1
          }
        }
      }

      const settledOrderDraft: RegistrationOrder = {
        ...draftOrder,
        participants: updatedParticipants,
      }
      eticketRecord = buildImmediateETicketRecord(settledOrderDraft)

      // In browser or production mode, always dispatch real email via /api/send-eticket SMTP/Resend relay!
      if (typeof window !== 'undefined' || emailConfig.value.mode === 'production') {
        void dispatchETicketEmail(settledOrderDraft, emailConfig.value).then((delivered) => {
          const targetIdx = orders.value.findIndex((o) => o.orderId === orderId)
          const currentOrd = targetIdx !== -1 ? orders.value[targetIdx] : undefined
          if (currentOrd && targetIdx !== -1) {
            orders.value[targetIdx] = {
              ...currentOrd,
              eticket: delivered,
            }
            persistAll()
          }
        })
      }

      if (wasExpiredOrFailed) {
        recordGuardEvent(
          'LATE_PAID_RECONCILED',
          `Pembayaran ${orderId} masuk setelah status ${existing.payment.status}. Dana terverifikasi — E-Ticket & BIB tetap diterbitkan otomatis ke ${existing.buyer.email}.`,
          orderId,
          existing.idempotencyKey,
        )
      }
    }

    const updatedOrder: RegistrationOrder = {
      ...existing,
      participants: updatedParticipants,
      payment: updatedPayment,
      eticket: eticketRecord,
    }

    orders.value[idx] = updatedOrder
    persistAll()
    return { order: updatedOrder, blocked: false }
  } finally {
    settlingOrderIds.delete(orderId)
  }
}

/**
 * Resends (or forwards) the official E-Ticket email for a `PAID` order.
 */
async function resendOrderETicketEmail(
  orderId: string,
  overrideRecipientEmail?: string,
): Promise<{ ok: boolean; message: string; eticket?: ETicketRecord }> {
  const idx = orders.value.findIndex((o) => o.orderId === orderId)
  const existing = idx !== -1 ? orders.value[idx] : undefined
  if (!existing || idx === -1) {
    return { ok: false, message: 'Pesanan tidak ditemukan.' }
  }
  if (existing.payment.status !== 'PAID') {
    return { ok: false, message: 'E-Ticket hanya diterbitkan setelah pembayaran berstatus LUNAS.' }
  }

  const delivered = await dispatchETicketEmail(existing, emailConfig.value, {
    overrideRecipientEmail,
    forceResend: true,
  })
  orders.value[idx] = {
    ...existing,
    eticket: delivered,
  }
  persistAll()
  return {
    ok: delivered.status === 'SENT',
    message: delivered.lastNote,
    eticket: delivered,
  }
}

async function syncOrderPaymentStatus(orderId: string): Promise<{
  order: RegistrationOrder | null
  changed: boolean
  message: string
}> {
  const existing = getOrderById(orderId)
  if (!existing) {
    return {
      order: null,
      changed: false,
      message: 'Nomor pesanan tidak ditemukan.',
    }
  }

  if (existing.payment.status === 'PAID') {
    return {
      order: existing,
      changed: false,
      message: `Pesanan ${orderId} sudah LUNAS dan E-Ticket telah dikirim ke ${existing.buyer.email}.`,
    }
  }

  const inquiry = await inquirePaymentSession(
    orderId,
    existing.payment,
    pgConfig.value,
    Date.now(),
  )

  if (inquiry.status !== existing.payment.status) {
    const applied = handlePaymentWebhook(orderId, inquiry.status, inquiry.statusNote)
    return {
      order: applied.order,
      changed: true,
      message:
        inquiry.status === 'PAID'
          ? `Pembayaran ${orderId} terkonfirmasi LUNAS! E-Ticket resmi telah dikirim ke ${existing.buyer.email}.`
          : inquiry.statusNote,
    }
  }

  return {
    order: existing,
    changed: false,
    message:
      existing.payment.status === 'PENDING'
        ? 'Tagihan masih menunggu pembayaran. Jika baru saja membayar, silakan cek kembali beberapa detik lagi.'
        : inquiry.statusNote,
  }
}

function findOrders(query: string): RegistrationOrder[] {
  const q = sanitizeText(query, 80).toLowerCase()
  if (!q) return orders.value
  const qDigits = sanitizePhoneDigits(query)

  return orders.value.filter((o) => {
    if (o.orderId.toLowerCase().includes(q)) return true
    if (o.bookingCode.toLowerCase().includes(q)) return true
    if (o.buyer.email.toLowerCase().includes(q)) return true
    if (o.buyer.fullName.toLowerCase().includes(q)) return true
    if (qDigits.length >= 6 && o.buyer.phone.includes(qDigits)) return true
    if (o.payment.vaNumber && o.payment.vaNumber.includes(q)) return true
    return o.participants.some(
      (p) =>
        p.email.toLowerCase().includes(q) ||
        p.fullName.toLowerCase().includes(q) ||
        p.bibName.toLowerCase().includes(q) ||
        (p.ticketNumber?.toLowerCase().includes(q) ?? false) ||
        (qDigits.length >= 6 && p.phone.includes(qDigits)) ||
        (p.assignedBibNumber?.toLowerCase().includes(q) ?? false),
    )
  })
}

function updateCategoryQuota(categoryId: RaceCategoryId, nextQuota: number): void {
  const cat = categories.value.find((c) => c.id === categoryId)
  if (!cat) return
  const minAllowed = Math.max(1, cat.registeredCount)
  cat.quota = Math.max(minAllowed, Math.round(Number(nextQuota) || minAllowed))
  persistAll()
}

function updateTier(updated: PricingTier): void {
  const idx = tiers.value.findIndex((t) => t.id === updated.id)
  if (idx !== -1) {
    tiers.value[idx] = {
      ...updated,
      name: sanitizeText(updated.name, 48) || 'Tier Tiket',
      tag: sanitizeText(updated.tag, 24).toUpperCase() || 'TIER',
      prices: {
        funrun: Math.max(0, Math.round(Number(updated.prices.funrun) || 0)),
        kiddash: Math.max(0, Math.round(Number(updated.prices.kiddash) || 0)),
      },
    }
    persistAll()
  }
}

function addTier(newTier: PricingTier): void {
  tiers.value.push({
    ...newTier,
    name: sanitizeText(newTier.name, 48) || 'Gelombang Baru',
    tag: sanitizeText(newTier.tag, 24).toUpperCase() || 'TIER',
  })
  persistAll()
}

function deleteTier(tierId: string): void {
  if (tiers.value.length <= 1) return
  tiers.value = tiers.value.filter((t) => t.id !== tierId)
  persistAll()
}

function resetTiersToDefault(): void {
  tiers.value = createDefaultTiers()
  simulatedNowMs.value = null
  persistAll()
}

function setSimulatedTime(epochMs: number | null): void {
  simulatedNowMs.value = epochMs
}

function jumpToTier(tierId: string): void {
  const target = tiers.value.find((t) => t.id === tierId)
  if (!target) return
  const start = parseLocalDateTime(target.startAt)
  const end = parseLocalDateTime(target.endAt)
  if (start > 0 && end > start) {
    const offset = Math.min(2 * 60 * 1000, Math.floor((end - start) / 4))
    simulatedNowMs.value = start + offset
  }
}

function updatePgConfig(next: PaymentGatewayConfig): void {
  const safeApiUrl = isValidEndpointUrl(next.apiBaseUrl)
    ? next.apiBaseUrl.trim()
    : DEFAULT_PG_CONFIG.apiBaseUrl
  const safeWebhookUrl = isValidEndpointUrl(next.webhookUrl)
    ? next.webhookUrl.trim()
    : DEFAULT_PG_CONFIG.webhookUrl

  pgConfig.value = {
    ...next,
    partnerBankName: sanitizeText(next.partnerBankName, 60) || 'Bank Mandiri',
    apiBaseUrl: safeApiUrl,
    merchantId: sanitizeText(next.merchantId, 40) || DEFAULT_PG_CONFIG.merchantId,
    clientKey: sanitizeText(next.clientKey, 64) || DEFAULT_PG_CONFIG.clientKey,
    billerCode: (next.billerCode ?? '89508').replace(/\D/g, '').slice(0, 8) || '89508',
    snapChannelId: (next.snapChannelId ?? '95221').replace(/\D/g, '').slice(0, 8) || '95221',
    webhookUrl: safeWebhookUrl,
    expiryMinutes: Math.max(5, Math.min(1440, Math.round(Number(next.expiryMinutes) || 15))),
    channels: next.channels.map((c) => ({
      ...c,
      adminFee: Math.max(0, Math.round(Number(c.adminFee) || 0)),
      instructions: c.instructions.map((ins) => sanitizeText(ins, 180)),
    })),
  }
  persistAll()
}

function updateEmailConfig(next: EmailServiceConfig): void {
  emailConfig.value = {
    ...next,
    apiEndpoint: isValidEndpointUrl(next.apiEndpoint)
      ? next.apiEndpoint.trim()
      : DEFAULT_EMAIL_CONFIG.apiEndpoint,
    senderName: sanitizeText(next.senderName, 60) || DEFAULT_EMAIL_CONFIG.senderName,
    senderEmail: sanitizeEmail(next.senderEmail) || DEFAULT_EMAIL_CONFIG.senderEmail,
  }
  persistAll()
}

function notifyWaitlistNow(): number {
  const pending = waitlist.value.filter((w) => !w.notifiedAt)
  if (pending.length === 0) return 0
  const nowIso = new Date().toISOString()
  waitlist.value = waitlist.value.map((w) =>
    w.notifiedAt ? w : { ...w, notifiedAt: nowIso },
  )
  lastBroadcast.value = {
    sentAt: nowIso,
    recipientCount: pending.length,
    message: `Penjualan tiket ${DEFAULT_EVENT_INFO.brandName} telah DIBUKA! Pemberitahuan dikirim ke ${pending.length} pendaftar alert.`,
  }
  persistAll()
  return pending.length
}

function setSalesMode(mode: SalesMode): void {
  salesMode.value = mode
  if (isSalesOpen.value) {
    notifyWaitlistNow()
  }
  persistAll()
}

function addWaitlistEntry(entry: Omit<WaitlistEntry, 'id' | 'createdAt'>): WaitlistEntry {
  const cleanName = sanitizeText(entry.name, 80)
  const cleanEmail = sanitizeEmail(entry.email)
  const cleanPhone = sanitizePhoneDigits(entry.phone)

  if (cleanName.length < 2) {
    throw new Error('Nama lengkap minimal 2 karakter.')
  }
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Format email tidak valid.')
  }
  if (!isValidIndonesianPhone(cleanPhone)) {
    throw new Error('Nomor WhatsApp tidak valid.')
  }

  const existingIdx = waitlist.value.findIndex(
    (w) => w.email === cleanEmail || w.phone === cleanPhone,
  )
  if (existingIdx !== -1) {
    const existing = waitlist.value[existingIdx]!
    const updated: WaitlistEntry = {
      ...existing,
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      categoryId: entry.categoryId,
    }
    waitlist.value[existingIdx] = updated
    myWaitlistId.value = updated.id
    persistAll()
    return updated
  }

  const newEntry: WaitlistEntry = {
    id: `WL-${Date.now()}-${secureRandomToken(4)}`,
    name: cleanName,
    email: cleanEmail,
    phone: cleanPhone,
    categoryId: entry.categoryId,
    createdAt: new Date().toISOString(),
  }
  waitlist.value.unshift(newEntry)
  if (waitlist.value.length > MAX_WAITLIST_ENTRIES) {
    waitlist.value.length = MAX_WAITLIST_ENTRIES
  }
  myWaitlistId.value = newEntry.id
  persistAll()
  return newEntry
}

function formatWaNotificationLink(entry: WaitlistEntry): string {
  const normalized = toE164IndonesianPhone(entry.phone)
  const catLabel = entry.categoryId === 'kiddash' ? 'Kids Dash 1K (Anak)' : 'Fun Run 5K (Dewasa)'
  const text = `Halo ${entry.name}, kabar baik! Penjualan tiket ${DEFAULT_EVENT_INFO.brandName} untuk kategori ${catLabel} di ${DEFAULT_EVENT_INFO.venue} (24 Januari 2027) SUDAH DIBUKA. Yuk amankan slot Anda sekarang!`
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`
}

function resetDemoData(): void {
  clearGatewaySessionCache()
  clearSentEmailCache()
  inFlightIdempotencyKeys.clear()
  inFlightFingerprints.clear()
  settlingOrderIds.clear()
  inFlightReservedSeats.funrun = 0
  inFlightReservedSeats.kiddash = 0
  isPaymentLocked.value = false
  orderSequenceCounter = 1000

  categories.value = structuredClone(DEFAULT_CATEGORIES)
  tiers.value = createDefaultTiers()
  salesMode.value = 'coming_soon'
  waitlist.value = []
  lastBroadcast.value = null
  myWaitlistId.value = null
  pgConfig.value = structuredClone(DEFAULT_PG_CONFIG)
  emailConfig.value = structuredClone(DEFAULT_EMAIL_CONFIG)
  orders.value = createSeedOrders()
  guardLogs.value = []
  simulatedNowMs.value = null
  rotateCheckoutIdempotencyKey()
  persistAll()
}

function exportParticipantsCsv(): string {
  const headers = [
    'Kode Booking',
    'Order ID',
    'No. E-Ticket',
    'Status Pembayaran',
    'Email E-Ticket Terkirim',
    'BIB Number',
    'Kategori Tiket',
    'Tier Harga',
    'Harga Tiket',
    'Nama Pemesan',
    'Email Pemesan',
    'WA Pemesan',
    'Nama Peserta (Pemegang Tiket)',
    'Nama di BIB',
    'Gender',
    'Tanggal Lahir',
    'Golongan Darah',
    'Ukuran Jersey',
    'Kontak Darurat / Wali',
    'HP Darurat',
    'Bank / Channel PG',
    'Referensi SNAP PG',
  ]

  const rows: string[] = [headers.map(escapeCsvCell).join(',')]

  for (const order of orders.value) {
    for (const p of order.participants) {
      rows.push(
        [
          order.bookingCode,
          order.orderId,
          p.ticketNumber ?? 'BELUM TERBIT',
          order.payment.status,
          order.eticket?.status === 'SENT' ? `TERKIRIM (${order.eticket.recipientEmail})` : 'BELUM',
          p.assignedBibNumber ?? 'BELUM TERBIT',
          p.categoryName ?? order.categoryName,
          order.tierName,
          p.unitPrice ?? order.unitPrice,
          order.buyer.fullName,
          order.buyer.email,
          order.buyer.phone,
          p.fullName,
          p.bibName,
          p.gender,
          p.birthDate,
          p.bloodType,
          p.jerseySize,
          p.emergencyName,
          p.emergencyPhone,
          order.payment.channelName,
          order.payment.pgReference,
        ]
          .map(escapeCsvCell)
          .join(','),
      )
    }
  }

  return rows.join('\n')
}

export function useFunrunStore() {
  ensureInitialized()

  return {
    portalMode,
    buyerView,
    isAdminAuthenticated,
    isCheckingAdminSession,
    adminLockoutRemainingSec,
    preselectedCategoryId,
    lastCheckedQuery,
    categories,
    tiers,
    pgConfig,
    emailConfig,
    enabledChannels,
    orders,
    guardLogs,
    salesMode,
    effectiveSalesStatus,
    isSalesOpen,
    waitlist,
    lastBroadcast,
    myWaitlistEntry,
    isPaymentLocked,
    nowMs,
    simulatedNowMs,
    effectiveNowMs,
    pricingState,
    getReservedPendingCount,
    getAvailableQuota,
    sweepExpiredPendingOrders,
    switchPortal,
    setBuyerView,
    startRegistration,
    checkAdminSession,
    loginAdmin,
    logoutAdmin,
    setSalesMode,
    addWaitlistEntry,
    notifyWaitlistNow,
    formatWaNotificationLink,
    getOrCreateCheckoutIdempotencyKey,
    rotateCheckoutIdempotencyKey,
    saveActiveOrderId,
    getOrderById,
    getActiveSessionOrder,
    createOrderAndPayment,
    handlePaymentWebhook,
    resendOrderETicketEmail,
    syncOrderPaymentStatus,
    findOrders,
    updateCategoryQuota,
    updateTier,
    addTier,
    deleteTier,
    resetTiersToDefault,
    setSimulatedTime,
    jumpToTier,
    updatePgConfig,
    updateEmailConfig,
    resetDemoData,
    exportParticipantsCsv,
  }
}
